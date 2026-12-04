"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.readTerminalConfig = readTerminalConfig;
exports.writeTerminalConfig = writeTerminalConfig;
const electron_1 = require("electron");
const promises_1 = __importDefault(require("node:fs/promises"));
const node_path_1 = __importDefault(require("node:path"));
const DEFAULT_CONFIG = {
    deploymentMode: 'MODE_A',
    serverUrl: 'http://127.0.0.1:4000',
    terminalCode: 'HOST-MAIN-01',
    terminalName: 'Primary Host Terminal',
    terminalType: 'ALL_IN_ONE',
    autoStartLocalServer: true,
};
function getConfigPath() {
    return node_path_1.default.join(electron_1.app.getPath('userData'), 'sfs-rms-terminal-config.json');
}
async function readTerminalConfig() {
    try {
        const raw = await promises_1.default.readFile(getConfigPath(), 'utf8');
        const parsed = JSON.parse(raw);
        return {
            ...DEFAULT_CONFIG,
            ...parsed,
        };
    }
    catch {
        return { ...DEFAULT_CONFIG };
    }
}
async function writeTerminalConfig(next) {
    const current = await readTerminalConfig();
    const merged = {
        ...current,
        ...next,
    };
    await promises_1.default.mkdir(node_path_1.default.dirname(getConfigPath()), { recursive: true });
    await promises_1.default.writeFile(getConfigPath(), JSON.stringify(merged, null, 2), 'utf8');
    return merged;
}
