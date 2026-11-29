import { useFileUrl } from '../../../entities/file';
import { Avatar } from '../../../shared/ui/surfaces';

export interface ChatAvatarProps {
  readonly name: string;
  readonly online: boolean;
  readonly photoFileId: number | null;
}

const WithPhoto = ({ photoFileId, ...rest }: ChatAvatarProps & { photoFileId: number }) => {
  // Never the original, which may be many megabytes; the letter shows until it is made.
  const link = useFileUrl(photoFileId, 'thumbnail');
  return <Avatar {...rest} photo={link.data} />;
};

export const ChatAvatar = (props: ChatAvatarProps) =>
  props.photoFileId === null ? (
    <Avatar name={props.name} online={props.online} />
  ) : (
    <WithPhoto {...props} photoFileId={props.photoFileId} />
  );
