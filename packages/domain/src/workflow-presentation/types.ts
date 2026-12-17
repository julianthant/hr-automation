export type PresentationTemplate = string;

export type TitleSchemeId =
  | "person-name"
  | "pdf-filename"
  | "catalog-label"
  | "operation-anchor"
  | "custom-template";

export type SubtitleSchemeId =
  | "eid-else-trace"
  | "trace-only"
  | "eid-only"
  | "email"
  | "custom-template";

export type TraceSchemeId =
  | "code-time-runid"
  | "custom-template";

export interface NamingPartTitle {
  scheme: TitleSchemeId;

  template?: PresentationTemplate;
}
export interface NamingPartSubtitle {
  scheme: SubtitleSchemeId;
  template?: PresentationTemplate;
}
export interface NamingPartTrace {
  scheme: TraceSchemeId;
  template?: PresentationTemplate;
}

export interface NamingConfig {
  title?: NamingPartTitle;
  subtitle?: NamingPartSubtitle;

  trace?: NamingPartTrace;
}

export interface StepDisplayRule {

  step: string;

  hidden?: boolean;

  label?: string;

  foldInto?: string;
}

export interface StepDisplayConfig {

  order?: string[];
  rules?: StepDisplayRule[];
}

export interface DelegationDisplayConfig {

  memberTitle?: NamingPartTitle;

  memberSubtitle?: NamingPartSubtitle;

  prepTitle?: NamingPartTitle;

  coordinatorLabelSuffix?: string;
}

export interface WorkflowPresentationConfig {
  naming?: NamingConfig;
  steps?: StepDisplayConfig;
  delegation?: DelegationDisplayConfig;
}

export interface WorkflowOverride {
  label?: string;
  category?: string;
  iconName?: string;
  detailFields?: Array<{
    key: string;
    label: string;
    editable?: boolean;
    displayInGrid?: boolean;
    multiline?: boolean;
    conditional?: boolean;
  }>;
  presets?: Array<{ id: string; label: string; skipSteps: string[]; description?: string }>;
  presentation?: WorkflowPresentationConfig;
}
