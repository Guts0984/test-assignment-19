import { fileLinkSchema } from '@messenger/shared/schemas/api/files';
import { useQuery } from '@tanstack/react-query';
import { filesLink } from '../../../shared/api/generated/files/files';

export const fileUrl = async (fileId: number, variant: 'original' | 'thumbnail') =>
  fileLinkSchema.parse(await filesLink(fileId, { variant })).url;

/** A short-lived link, renewed before it expires while it is on screen. */
export const useFileUrl = (fileId: number, variant: 'original' | 'thumbnail') =>
  useQuery({
    queryKey: ['file', fileId, variant],
    queryFn: () => fileUrl(fileId, variant),
    staleTime: 45_000,
    gcTime: 50_000,
    retry: false,
  });
