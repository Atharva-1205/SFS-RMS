import { type ChangeEvent, type FormEvent } from 'react';
import * as SwitchPrimitive from '@radix-ui/react-switch';
import { ImagePlus, Layers, Trash2 } from 'lucide-react';
import { type CategoryFormState, resolveAdminImageUrl } from './menuTypes';
import { Button } from '@/components/ui/Button';
import { Dialog, DialogContent } from '@/components/ui/Dialog';
import { cn } from '@/lib/utils';

interface CategoryEditorDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  catForm: CategoryFormState | null;
  onChangeForm: (next: CategoryFormState) => void;
  serverUrl: string;
  uploadingImage: boolean;
  isSaving: boolean;
  onUploadImage: (e: ChangeEvent<HTMLInputElement>) => void;
  onSave: (form: CategoryFormState) => void;
}

export function CategoryEditorDialog({
  open,
  onOpenChange,
  catForm,
  onChangeForm,
  serverUrl,
  uploadingImage,
  isSaving,
  onUploadImage,
  onSave,
}: CategoryEditorDialogProps) {
  const isEditing = Boolean(catForm?.id);
  const resolvedPreviewUrl = catForm
    ? resolveAdminImageUrl(catForm.imageUrl, serverUrl)
    : null;

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!catForm) return;
    onSave(catForm);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={isEditing ? `Edit Category · ${catForm?.name || ''}` : 'Create Menu Category'}
        description="Category names, order, and active state sync directly with website and QR menus."
        className="max-w-lg"
      >
        {catForm && (
          <form onSubmit={handleSubmit} className="space-y-4 text-xs">
            <div>
              <label htmlFor="cat-name" className="mb-1.5 block font-medium text-[#202A32]">
                Category Name *
              </label>
              <input
                id="cat-name"
                required
                minLength={2}
                value={catForm.name}
                onChange={(e) => onChangeForm({ ...catForm, name: e.target.value })}
                placeholder="e.g. Coastal Specials"
                className="h-9 w-full rounded-lg border border-[#202A32]/15 bg-white px-3 text-xs text-[#202A32] focus:border-[#501744] focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="cat-desc" className="mb-1.5 block font-medium text-[#202A32]">
                Description
              </label>
              <textarea
                id="cat-desc"
                rows={2}
                value={catForm.description}
                onChange={(e) => onChangeForm({ ...catForm, description: e.target.value })}
                placeholder="Short category subtitle or description..."
                className="w-full rounded-lg border border-[#202A32]/15 bg-white p-2.5 text-xs text-[#202A32] focus:border-[#501744] focus:outline-none"
              />
            </div>

            {/* Category Media */}
            <div className="rounded-lg border border-[#202A32]/10 bg-[#FAF8F5]/70 p-3 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="font-medium text-[#202A32]">Category Image</span>
                <div className="flex items-center gap-2">
                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-[#501744]/40 bg-white px-2.5 py-1 text-[11px] font-medium text-[#501744] hover:bg-[#501744]/5">
                    <ImagePlus className="h-3.5 w-3.5" />
                    <span>{uploadingImage ? 'Uploading...' : resolvedPreviewUrl ? 'Replace' : 'Upload'}</span>
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      className="sr-only"
                      disabled={uploadingImage}
                      onChange={onUploadImage}
                    />
                  </label>
                  {catForm.imageUrl && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => onChangeForm({ ...catForm, imageUrl: '' })}
                      className="h-7 px-2 text-red-700 hover:bg-red-50"
                    >
                      <Trash2 className="h-3 w-3" />
                    </Button>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-3">
                {resolvedPreviewUrl ? (
                  <img
                    src={resolvedPreviewUrl}
                    alt="Category preview"
                    className="h-14 w-14 shrink-0 rounded-md border border-[#202A32]/15 object-cover bg-white"
                  />
                ) : (
                  <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-md border border-dashed border-[#202A32]/20 bg-white text-[#202A32]/35">
                    <Layers className="h-4 w-4" />
                  </div>
                )}
                <input
                  value={catForm.imageUrl}
                  onChange={(e) => onChangeForm({ ...catForm, imageUrl: e.target.value })}
                  placeholder="/api/public/media/menu/..."
                  aria-label="Category image URL"
                  className="h-9 flex-1 rounded-lg border border-[#202A32]/15 bg-white px-2.5 font-mono text-[11px] focus:border-[#501744] focus:outline-none"
                />
              </div>
            </div>

            <label
              htmlFor="cat-active-switch"
              className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-[#202A32]/12 bg-white px-3.5 py-2.5"
            >
              <div>
                <p className="text-xs font-semibold text-[#202A32]">Category Active</p>
                <p className="text-[11px] text-[#202A32]/60">
                  Show this category and its dishes on public and QR menus.
                </p>
              </div>
              <SwitchPrimitive.Root
                id="cat-active-switch"
                checked={catForm.isActive}
                onCheckedChange={(checked) => onChangeForm({ ...catForm, isActive: checked })}
                className={cn(
                  'relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#501744]',
                  catForm.isActive ? 'bg-[#28563C]' : 'bg-[#202A32]/25'
                )}
              >
                <SwitchPrimitive.Thumb
                  className={cn(
                    'pointer-events-none block h-4 w-4 rounded-full bg-white shadow-sm transition-transform',
                    catForm.isActive ? 'translate-x-4' : 'translate-x-0.5'
                  )}
                />
              </SwitchPrimitive.Root>
            </label>

            <div className="flex justify-end gap-2 border-t border-[#202A32]/10 pt-3">
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
                disabled={isSaving}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={isSaving || uploadingImage}>
                {isSaving ? 'Saving...' : isEditing ? 'Save Category' : 'Create Category'}
              </Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

