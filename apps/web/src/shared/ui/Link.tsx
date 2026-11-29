import type { AnchorHTMLAttributes } from 'react';
import { navigate } from '../lib/location';

export const Link = ({
  href,
  onClick,
  ...props
}: AnchorHTMLAttributes<HTMLAnchorElement> & { readonly href: string }) => (
  <a
    href={href}
    onClick={(event) => {
      onClick?.(event);
      const plain = !event.metaKey && !event.ctrlKey && !event.shiftKey && event.button === 0;
      if (!plain || event.defaultPrevented) return;
      event.preventDefault();
      navigate(href);
    }}
    {...props}
  />
);
