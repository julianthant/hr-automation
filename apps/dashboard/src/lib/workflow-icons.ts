import {
  Briefcase,
  ClipboardSignature,
  Download,
  FileScan,
  FileText,
  Phone,
  Search,
  UploadCloud,
  UserMinus,
  Users,
  Workflow,
  type LucideIcon,
} from "lucide-react";

const WORKFLOW_ICONS: Record<string, LucideIcon> = {
  Briefcase,
  ClipboardSignature,
  Download,
  FileScan,
  FileText,
  Phone,
  Search,
  UploadCloud,
  UserMinus,
  Users,
};

export function getWorkflowIcon(iconName: string | undefined | null): LucideIcon {
  if (!iconName) return Workflow;
  const icon = WORKFLOW_ICONS[iconName];
  if (icon) return icon;
  return Workflow;
}
