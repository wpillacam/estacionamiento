import type { ComponentPropsWithoutRef } from 'react';

export default function SelectField({ className, ...props }: ComponentPropsWithoutRef<'select'>) {
  return <select {...props} className={className ? `wari-select ${className}` : 'wari-select'}/>;
}
