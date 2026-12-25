import type { ComponentProps } from 'react';
import { Slot } from 'radix-ui';
import { cva } from 'class-variance-authority';
import { cn } from '../../utils';

const variants = cva('button', {
  variants: {
    variant: {
      default: 'button-primary',
      outline: 'button-outline',
      ghost: 'button-ghost',
      danger: 'button-danger'
    }
  },
  defaultVariants: { variant: 'default' }
});
export function Button({
  className,
  variant,
  asChild,
  ...props
}: ComponentProps<'button'> & { variant?: 'default' | 'outline' | 'ghost' | 'danger'; asChild?: boolean }) {
  const Component = asChild ? Slot.Root : 'button';
  return <Component data-slot="button" className={cn(variants({ variant }), className)} {...props} />;
}
export function Input({ className, ...props }: ComponentProps<'input'>) {
  return <input data-slot="input" className={cn('input', className)} {...props} />;
}
export function Card({ className, ...props }: ComponentProps<'section'>) {
  return <section data-slot="card" className={cn('card', className)} {...props} />;
}
