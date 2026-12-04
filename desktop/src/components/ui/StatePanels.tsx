import { AlertCircle, Inbox, Loader2 } from 'lucide-react';
import { Button } from './Button';

export function LoadingState({ message = 'Loading operational data...' }: { message?: string }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-lg border border-[#202A32]/10 bg-white py-14 text-center">
      <Loader2 className="h-7 w-7 animate-spin text-[#501744]" />
      <p className="mt-3 text-sm font-medium text-[#202A32]/75">{message}</p>
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-[#202A32]/20 bg-white px-6 py-12 text-center">
      <Inbox className="h-8 w-8 text-[#28563C]/70" />
      <h4 className="mt-3 text-base font-semibold text-[#202A32]">{title}</h4>
      <p className="mt-1 max-w-md text-xs text-[#202A32]/70">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-lg border border-red-200 bg-red-50 px-6 py-10 text-center">
      <AlertCircle className="h-7 w-7 text-red-700" />
      <h4 className="mt-2.5 text-sm font-semibold text-red-900">Unable to load module data</h4>
      <p className="mt-1 max-w-lg text-xs text-red-800">{message}</p>
      {onRetry && (
        <Button variant="outline" size="sm" className="mt-4" onClick={onRetry}>
          Retry Request
        </Button>
      )}
    </div>
  );
}

