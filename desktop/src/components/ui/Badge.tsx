import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const badgeVariants = cva(
  'inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium tracking-wide',
  {
    variants: {
      variant: {
        neutral: 'bg-[#F2F3F1] text-[#202A32] border border-[#202A32]/15',
        forest: 'bg-[#28563C]/12 text-[#28563C] border border-[#28563C]/25',
        plum: 'bg-[#501744]/12 text-[#501744] border border-[#501744]/25',
        ivory: 'bg-[#FFF9E8] text-[#501744] border border-[#501744]/20',
        warning: 'bg-amber-100 text-amber-900 border border-amber-300',
        danger: 'bg-red-100 text-red-800 border border-red-300',
      },
    },
    defaultVariants: {
      variant: 'neutral',
    },
  }
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}

