import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';

export const Dialog = DialogPrimitive.Root;
export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogClose = DialogPrimitive.Close;

export function DialogContent({
  className,
  children,
  title,
  description,
  ...props
}: DialogPrimitive.DialogContentProps & { title: string; description?: string }) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-[#202A32]/50 backdrop-blur-[1px]" />
      <DialogPrimitive.Content
        className={cn(
          'fixed left-1/2 top-1/2 z-50 w-[94vw] max-w-lg max-h-[92dvh] overflow-y-auto -translate-x-1/2 -translate-y-1/2 rounded-lg border border-[#202A32]/15 bg-white p-4 sm:p-6 shadow-xl focus:outline-none',
          className
        )}
        {...props}
      >
        <div className="mb-4 flex items-start justify-between gap-4 border-b border-[#202A32]/10 pb-3">
          <div>
            <DialogPrimitive.Title className="text-lg font-semibold text-[#202A32]">
              {title}
            </DialogPrimitive.Title>
            {description && (
              <DialogPrimitive.Description className="mt-1 text-xs text-[#202A32]/70">
                {description}
              </DialogPrimitive.Description>
            )}
          </div>
          <DialogPrimitive.Close
            className="rounded p-1 text-[#202A32]/60 hover:bg-[#F2F3F1] hover:text-[#202A32]"
            aria-label="Close dialog"
          >
            <X className="h-4 w-4" />
          </DialogPrimitive.Close>
        </div>
        {children}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

