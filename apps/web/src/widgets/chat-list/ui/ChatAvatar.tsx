import { useFileUrl } from '../../../entities/file';
import { Avatar } from '../../../shared/ui/surfaces';

export interface ChatAvatarProps {
  readonly name: string;
  readonly online: boolean;
  readonly photoFileId: number | null;
}

const WithPhoto = ({ photoFileId, ...rest }: ChatAvatarProps & { photoFileId: number }) => {
  const link = useFileUrl(photoFileId, 'original');
  return <Avatar {...rest} photo={link.data} />;
};

export const ChatAvatar = (props: ChatAvatarProps) =>
  props.photoFileId === null ? (
    <Avatar name={props.name} online={props.online} />
  ) : (
    <WithPhoto {...props} photoFileId={props.photoFileId} />
  );
