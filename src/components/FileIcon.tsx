import React from 'react';
import {
  FileText,
  FileSpreadsheet,
  Presentation,
  FileImage,
  FileVideo,
  FileAudio,
  FileArchive,
  FileCode,
  File as FileGeneric,
} from 'lucide-react';
import { getFileCategory } from '../utils/dateUtils';

interface FileIconProps {
  name: string;
  mimeType?: string;
  iconLink?: string;
  className?: string;
}

export const FileIcon: React.FC<FileIconProps> = ({
  name,
  mimeType,
  iconLink,
  className = 'w-4 h-4',
}) => {
  const [imgError, setImgError] = React.useState(false);

  if (iconLink && !imgError) {
    return (
      <img
        src={iconLink}
        alt={name}
        referrerPolicy="no-referrer"
        className={`${className} object-contain shrink-0`}
        onError={() => setImgError(true)}
      />
    );
  }

  const { category } = getFileCategory(name, mimeType);
  switch (category) {
    case 'pdf':
      return <FileText className={`${className} text-red-600 shrink-0`} />;
    case 'word':
      return <FileText className={`${className} text-blue-600 shrink-0`} />;
    case 'excel':
      return <FileSpreadsheet className={`${className} text-emerald-600 shrink-0`} />;
    case 'ppt':
      return <Presentation className={`${className} text-orange-600 shrink-0`} />;
    case 'image':
      return <FileImage className={`${className} text-purple-600 shrink-0`} />;
    case 'video':
      return <FileVideo className={`${className} text-indigo-600 shrink-0`} />;
    case 'audio':
      return <FileAudio className={`${className} text-cyan-600 shrink-0`} />;
    case 'archive':
      return <FileArchive className={`${className} text-amber-600 shrink-0`} />;
    case 'code':
      return <FileCode className={`${className} text-slate-600 shrink-0`} />;
    default:
      return <FileGeneric className={`${className} text-slate-500 shrink-0`} />;
  }
};
