import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const hmsRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(hmsRoot, '..');
const serverDir = path.join(hmsRoot, 'server');
const desktopDir = path.join(hmsRoot, 'desktop');
const sharedDir = path.join(hmsRoot, 'packages', 'shared');
const stagingRoot = path.join(desktopDir, 'build-resources');
const stagedServerDir = path.join(stagingRoot, 'server');
const stagedFrontendDir = path.join(stagingRoot, 'frontend');
const stagedNodeModules = path.join(stagedServerDir, 'node_modules');

function ensureExists(targetPath, label) {
  if (!fs.existsSync(targetPath)) {
    throw new Error(`Missing required ${label} at ${targetPath}. Run "npm run build" in HMS first.`);
  }
}

function resolvePackageDir(pkgName, searchRoots) {
  const rel = path.join(...pkgName.split('/'));
  for (const root of searchRoots) {
    const candidate = path.join(root, rel);
    if (fs.existsSync(path.join(candidate, 'package.json'))) {
      return candidate;
    }
  }
  return null;
}

function collectRuntimeDeps(entryPkgJsonPath) {
  const entryPkg = JSON.parse(fs.readFileSync(entryPkgJsonPath, 'utf8'));
  const queue = Object.keys(entryPkg.dependencies || {});
  const visited = new Set();
  const discovered = new Map();

  const baseRoots = [
    path.join(serverDir, 'node_modules'),
    path.join(hmsRoot, 'node_modules'),
  ];

  while (queue.length > 0) {
    const pkgName = queue.shift();
    if (!pkgName || visited.has(pkgName)) continue;
    visited.add(pkgName);

    if (pkgName === '@sfs-rms/shared') {
      continue;
    }

    const pkgDir = resolvePackageDir(pkgName, baseRoots);
    if (!pkgDir) continue;
    discovered.set(pkgName, pkgDir);

    const pkgJson = JSON.parse(fs.readFileSync(path.join(pkgDir, 'package.json'), 'utf8'));
    const nextDeps = {
      ...(pkgJson.dependencies || {}),
      ...(pkgJson.optionalDependencies || {}),
    };

    const nestedModules = path.join(pkgDir, 'node_modules');
    for (const childName of Object.keys(nextDeps)) {
      if (resolvePackageDir(childName, [nestedModules])) {
        // Handled cleanly inside recursive dereferenced copy of pkgDir
        continue;
      }
      if (!visited.has(childName)) {
        queue.push(childName);
      }
    }
  }

  return discovered;
}

function buildSquareIcon() {
  const logoSrc = path.join(
    repoRoot,
    'website',
    'src',
    'assets',
    'photos',
    'Sea.Fire.Salt Logo with Yellow Tagline.png'
  );
  const pngOut = path.join(stagingRoot, 'icon.png');
  const icoOut = path.join(stagingRoot, 'icon.ico');

  const psScript = `
Add-Type -AssemblyName System.Drawing
$src = [System.Drawing.Image]::FromFile('${logoSrc.replace(/'/g, "''")}')
$size = 256
$bmp = New-Object System.Drawing.Bitmap $size, $size
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
$g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$bg = [System.Drawing.ColorTranslator]::FromHtml('#202A32')
$g.Clear($bg)
$pad = 16
$maxW = $size - ($pad * 2)
$ratio = [Math]::Min($maxW / $src.Width, ($size * 0.72) / $src.Height)
$w = [int][Math]::Round($src.Width * $ratio)
$h = [int][Math]::Round($src.Height * $ratio)
$x = [int](($size - $w) / 2)
$y = [int](($size - $h) / 2)
$g.DrawImage($src, $x, $y, $w, $h)
$bmp.Save('${pngOut.replace(/'/g, "''")}', [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose()
$bmp.Dispose()
$src.Dispose()
`;

  execFileSync('powershell.exe', ['-NoProfile', '-Command', psScript], { stdio: 'inherit' });

  const pngBuf = fs.readFileSync(pngOut);
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // Reserved
  header.writeUInt16LE(1, 2); // Type: 1 = ICO
  header.writeUInt16LE(1, 4); // Image count: 1

  const dirEntry = Buffer.alloc(16);
  dirEntry.writeUInt8(0, 0); // Width: 0 means 256px
  dirEntry.writeUInt8(0, 1); // Height: 0 means 256px
  dirEntry.writeUInt8(0, 2); // Color palette
  dirEntry.writeUInt8(0, 3); // Reserved
  dirEntry.writeUInt16LE(1, 4); // Color planes
  dirEntry.writeUInt16LE(32, 6); // Bits per pixel
  dirEntry.writeUInt32LE(pngBuf.length, 8); // Size of image data
  dirEntry.writeUInt32LE(header.length + dirEntry.length, 12); // Offset

  fs.writeFileSync(icoOut, Buffer.concat([header, dirEntry, pngBuf]));
}

function main() {
  ensureExists(path.join(serverDir, 'dist', 'index.js'), 'server build');
  ensureExists(path.join(sharedDir, 'dist', 'index.js'), 'shared package build');
  ensureExists(path.join(desktopDir, 'dist', 'index.html'), 'desktop frontend build');
  ensureExists(path.join(desktopDir, 'dist-electron', 'main.js'), 'electron main build');

  fs.rmSync(stagingRoot, { recursive: true, force: true });
  fs.mkdirSync(stagedServerDir, { recursive: true });
  fs.mkdirSync(stagedFrontendDir, { recursive: true });
  fs.mkdirSync(stagedNodeModules, { recursive: true });

  // Ensure Electron loads CommonJS dist-electron cleanly even when package.json is ESM
  fs.writeFileSync(
    path.join(desktopDir, 'dist-electron', 'package.json'),
    JSON.stringify({ type: 'commonjs' }, null, 2)
  );

  // 1. Copy compiled frontend bundle
  fs.cpSync(path.join(desktopDir, 'dist'), stagedFrontendDir, { recursive: true });

  // 2. Copy compiled backend + prisma schema/migrations + bundled menu media
  fs.cpSync(path.join(serverDir, 'dist'), path.join(stagedServerDir, 'dist'), {
    recursive: true,
  });
  fs.copyFileSync(
    path.join(serverDir, 'package.json'),
    path.join(stagedServerDir, 'package.json')
  );
  fs.cpSync(path.join(serverDir, 'prisma', 'schema.prisma'), path.join(stagedServerDir, 'prisma', 'schema.prisma'));
  fs.cpSync(path.join(serverDir, 'prisma', 'migrations'), path.join(stagedServerDir, 'prisma', 'migrations'), {
    recursive: true,
  });

  const mediaSrc = path.join(serverDir, 'uploads', 'menu');
  if (fs.existsSync(mediaSrc)) {
    fs.cpSync(mediaSrc, path.join(stagedServerDir, 'uploads', 'menu'), { recursive: true });
  }

  const envExampleSrc = path.join(hmsRoot, '.env.example');
  if (fs.existsSync(envExampleSrc)) {
    fs.copyFileSync(envExampleSrc, path.join(stagedServerDir, '.env.example'));
  }

  // 3. Stage @sfs-rms/shared without workspace symlinks
  const sharedDest = path.join(stagedNodeModules, '@sfs-rms', 'shared');
  fs.mkdirSync(sharedDest, { recursive: true });
  fs.copyFileSync(path.join(sharedDir, 'package.json'), path.join(sharedDest, 'package.json'));
  fs.cpSync(path.join(sharedDir, 'dist'), path.join(sharedDest, 'dist'), { recursive: true });

  // 4. Copy generated Prisma client artifacts
  const dotPrismaCandidates = [
    path.join(serverDir, 'node_modules', '.prisma'),
    path.join(hmsRoot, 'node_modules', '.prisma'),
  ];
  for (const cand of dotPrismaCandidates) {
    if (fs.existsSync(cand)) {
      fs.cpSync(cand, path.join(stagedNodeModules, '.prisma'), {
        recursive: true,
        dereference: true,
      });
      break;
    }
  }

  // 5. Copy production node_modules runtime graph
  const deps = collectRuntimeDeps(path.join(serverDir, 'package.json'));
  for (const [pkgName, pkgDir] of deps.entries()) {
    const dest = path.join(stagedNodeModules, ...pkgName.split('/'));
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.cpSync(pkgDir, dest, { recursive: true, dereference: true });
  }

  // 6. Generate 256x256 Windows PNG & ICO icon
  buildSquareIcon();

  console.log(
    `Staged Electron resources cleanly (${deps.size} server runtime packages, icon, frontend, server, uploads/menu).`
  );
}

main();
