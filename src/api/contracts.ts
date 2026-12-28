export type EventCallback<T> = (event: { payload: T }) => void;

export type ProviderType = 'ollama' | 'claudeCode' | 'hostedApi' | 'geminiCli' | 'openAiCli' | 'liteLlm' | 'autoRouter' | string;

export interface ChannelConfig {
  enabled: boolean;
  telegramEnabled: boolean;
  whatsappEnabled: boolean;
  defaultProjectRouting: string;
  telegramDefaultChatId: string;
  whatsappPhoneNumberId: string;
  whatsappDefaultRecipient: string;
  notes: string;
  hasTelegramToken: boolean;
  hasWhatsappToken: boolean;
}

export interface WhatsAppInfo {
  ok: boolean;
  displayPhoneNumber?: string;
  verifiedName?: string;
  id?: string;
}

export interface OllamaConfig {
  model: string;
  apiUrl: string;
  detectedPath?: string;
}

export interface ClaudeConfig {
  model: string;
  detectedPath?: string;
}

export interface HostedConfig {
  provider: string;
  model: string;
  apiKeySecretId: string;
}

export interface GeminiCliConfig {
  command: string;
  modelAlias: string;
  apiKeySecretId: string;
  apiKeyEnvVar?: string;
  detectedPath?: string;
}

export interface OpenAiCliConfig {
  command: string;
  modelAlias: string;
  apiKeySecretId: string;
  apiKeyEnvVar?: string;
  detectedPath?: string;
}

export interface OpenAiAuthStatus {
  connected: boolean;
  method: string;
  details: string;
}

export interface GoogleAuthStatus {
  connected: boolean;
  method: string;
  details: string;
}

export interface LiteLlmRoutingStrategy {
  defaultModel: string;
  researchModel: string;
  codingModel: string;
  editingModel: string;
}

export interface LiteLlmConfig {
  enabled: boolean;
  baseUrl: string;
  apiKeySecretId: string;
  strategy: LiteLlmRoutingStrategy;
  shadowMode: boolean;
}

export type ModelRouterMode = 'auto' | 'localOnly' | 'cloudOnly' | 'privacyFirst' | 'performanceFirst';
export type ModelRouterFallback = 'none' | 'cloud' | 'cloudRedacted' | 'askUser' | 'local';

export interface ModelRouterConfig {
  enabled: boolean;
  mode: ModelRouterMode;
  localProvider: ProviderType;
  cloudProvider: ProviderType;
  fallback: ModelRouterFallback;
  localTimeoutMs: number;
  backgroundTimeoutMs: number;
  defaultPrivacyLevel: 'public' | 'internal' | 'workspace-private' | 'repo-private' | 'secret' | (string & {});
  logDecisions: boolean;
}

export interface CustomCliConfig {
  id: string;
  name: string;
  command: string;
  model?: string;
  apiKeySecretId?: string;
  apiKeyEnvVar?: string;
  detectedPath?: string;
  isConfigured: boolean;
  settingsFilePath?: string;
  mcpConfigFlag?: string;
  isCloud?: boolean;
  supportsImages?: boolean;
}

export interface McpServerConfig {
  id: string;
  name: string;
  description?: string;
  command: string;
  args: string[];
  env?: Record<string, string>;
  secretsEnv?: Record<string, string>;
  enabled: boolean;
  stars?: number;
  author?: string;
  source?: string;
  categories?: string[];
  iconUrl?: string;
}

export type TelemetryPayloadValue = string | number | boolean | null | undefined;

export interface ChatResponse {
  content: string;
}

export interface Tool {
  name: string;
  description: string;
  input_schema: any;
}

export interface ProjectSettings {
  name: string;
  goal?: string;
  auto_save?: boolean;
  encryption_enabled?: boolean;
  preferred_skills?: string[];
  personalization_rules?: string;
  brand_settings?: string;
  domain_keywords?: string[];
  avoided_keywords?: string[];
}

export interface ContextStatus {
  hasPersonas: boolean;
  hasCompetitors: boolean;
  hasWritingStyle: boolean;
  hasBrandDesign: boolean;
  hasDomainKeywords: boolean;
  hasAvoidedKeywords: boolean;
  hasContextIndex: boolean;
}

export interface Project {
  id: string;
  name: string;
  goal: string;
  skills: string[];
  created_at: string;
}

export interface ChatImageAttachmentPayload {
  id?: string;
  name: string;
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif' | string;
  dataUrl: string;
  sizeBytes?: number;
  width?: number;
  height?: number;
}

export interface ChatAttachmentMeta {
  name: string;
  mimeType: string;
  sizeBytes?: number;
}

export type VoiceFallbackProvider = 'auto' | 'openAi' | 'gemini' | 'localWhisper' | 'none';

export interface VoiceInputSettings {
  fallbackProvider?: VoiceFallbackProvider;
  language?: string;
}

export interface VoiceCapabilities {
  fallbackProviders: {
    openAi: boolean;
    gemini: boolean;
    localWhisper: boolean;
  };
  availableProviders: string[];
  configuredFallback: VoiceFallbackProvider | string;
  resolvedFallback: string | null;
}

export interface TranscribeResponse {
  text: string;
  provider: string;
}

export interface ChatMessage {
  role: string;
  content: string;
  attachments?: ChatImageAttachmentPayload[];
  attachmentMeta?: ChatAttachmentMeta[];
}

export interface Secrets {
  claude_api_key?: string;
  gemini_api_key?: string;
  open_ai_api_key?: string;
  custom_api_keys?: Record<string, string>;
}

export interface SkillParameter {
  name: string;
  type: 'string' | 'number' | 'boolean' | 'array';
  description: string;
  required: boolean;
  default_value?: string;
}

export interface SkillExample {
  title: string;
  input: string;
  expected_output: string;
}

export interface Skill {
  id: string;
  name: string;
  description: string;
  prompt_template: string;
  capabilities: string[];
  parameters: SkillParameter[];
  examples: SkillExample[];
  version: string;
  created: string;
  updated: string;
}

export interface WorkflowSchedule {
  enabled: boolean;
  cron: string;
  timezone?: string;
  next_run_at?: string;
  last_triggered_at?: string;
}

export interface Workflow {
  id: string;
  project_id: string;
  name: string;
  description: string;
  steps: WorkflowStep[];
  version: string;
  created: string;
  updated: string;
  status?: string;
  last_run?: string;
  schedule?: WorkflowSchedule;
  notify_on_completion: boolean;
}

export interface WorkflowStep {
  id: string;
  name: string;
  step_type: 'input' | 'agent' | 'iteration' | 'synthesis' | 'conditional' | 'skill' | 'api_call' | 'script' | 'condition' | 'subagent' | 'update-file';
  config: StepConfig;
  depends_on: string[];
}

export interface StepConfig {
  skill_id?: string;
  parameters?: any;
  timeout?: number;
  continue_on_error?: boolean;
  max_retries?: number;
  source_type?: string;
  source_value?: string;
  output_file?: string;
  input_files?: string[];
  items_source?: string;
  parallel?: boolean;
  output_pattern?: string;
  condition?: string;
  then_step?: string;
  else_step?: string;
  artifact_type?: ArtifactType;
  artifact_title?: string;
  context?: string;
}

export interface WorkflowExecution {
  workflow_id: string;
  started: string;
  completed?: string;
  status: 'Running' | 'Completed' | 'Failed' | 'PartialSuccess' | 'Cancelled';
  error?: string;
  step_results: Record<string, StepResult>;
}

export interface StepResult {
  step_id: string;
  status: 'Pending' | 'Running' | 'Completed' | 'Failed' | 'Skipped';
  started: string;
  completed?: string;
  output_files: string[];
  error?: string;
  detailed_error?: string;
  logs: string[];
  next_step_id?: string;
}

export type ExecutionStatus = 'Running' | 'Completed' | 'Failed' | 'PartialSuccess' | 'Cancelled';

export interface WorkflowRunRecord {
  id: string;
  workflow_id: string;
  workflow_name: string;
  project_id: string;
  started: string;
  completed?: string;
  status: ExecutionStatus;
  error?: string;
  trigger: string;
  step_results: Record<string, StepResult>;
}

export interface WorkflowProgress {
  workflow_id: string;
  project_id: string;
  step_name: string;
  status: string;
  progress_percent: number;
}

export type ArtifactType = 'roadmap' | 'product_vision' | 'one_pager' | 'prd' | 'initiative' | 'competitive_research' | 'user_story' | 'insight' | 'presentation' | 'pr_faq' | 'blog';

export interface Artifact {
  id: string;
  artifactType: ArtifactType;
  title: string;
  content: string;
  projectId: string;
  sourceRefs: string[];
  confidence?: number;
  created: string;
  updated: string;
  metadata: Record<string, any>;
  path: string;
}

export interface CostBudget {
  dailyLimitUsd?: number;
  monthlyLimitUsd?: number;
  currentDailyUsd: number;
  currentMonthlyUsd: number;
}

export interface ProviderUsage {
  provider: string;
  providerName?: string;
  promptCount: number;
  responseCount: number;
  totalCostUsd: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCacheReadTokens: number;
  totalCacheCreationTokens: number;
  totalReasoningTokens: number;
}

export interface UsageStatistics {
  totalPrompts: number;
  totalResponses: number;
  totalCostUsd: number;
  totalTimeSavedMinutes: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCacheReadTokens: number;
  totalCacheCreationTokens: number;
  totalReasoningTokens: number;
  totalToolCalls: number;
  providerBreakdown: ProviderUsage[];
}

export interface InstallationConfig {
  app_data_path: string;
  is_first_install: boolean;
  claude_code_detected: boolean;
  ollama_detected: boolean;
  gemini_detected: boolean;
  openai_detected: boolean;
}

export interface ClaudeCodeInfo {
  installed: boolean;
  version?: string;
  path?: string;
  in_path: boolean;
  authenticated?: boolean;
}

export interface OllamaInfo {
  installed: boolean;
  version?: string;
  path?: string;
  running: boolean;
  in_path: boolean;
}

export interface GoogleInfo {
  installed: boolean;
  version?: string;
  path?: string;
  in_path: boolean;
  authenticated?: boolean;
  cliType?: 'agy' | 'gemini';
}

export type GeminiInfo = GoogleInfo;

export interface OpenAiCliInfo {
  installed: boolean;
  version?: string;
  path?: string;
  in_path: boolean;
}

export interface InstallationProgress {
  stage: 'initializing' | 'selecting_directory' | 'creating_structure' | 'detecting_dependencies' | 'installing_claude_code' | 'installing_ollama' | 'installing_gemini' | 'finalizing' | 'complete' | 'error';
  message: string;
  progress_percentage: number;
}

export interface InstallationResult {
  success: boolean;
  config: InstallationConfig;
  claude_code_info?: ClaudeCodeInfo;
  ollama_info?: OllamaInfo;
  gemini_info?: GeminiInfo;
  error_message?: string;
}

export interface SearchMatch {
  file_name: string;
  line_number: number;
  line_content: string;
  match_start: number;
  match_end: number;
}

export interface TraceLogPayload {
  message: string;
  timestamp: string;
}

export interface UpdateResult {
  success: boolean;
  backup_created: boolean;
  backup_path?: string;
  files_updated: string[];
  structure_verified: boolean;
  message: string;
}

export interface ResearchLogEntry {
  timestamp: string;
  provider: string;
  command?: string;
  content: string;
  chatFile?: string;
  attachmentSummary?: string;
  attachments?: string[];
}

export interface AppConfig {
  app_data_directory: string;
  installation_date: string;
  version: string;
  claude_code_enabled: boolean;
  ollama_enabled: boolean;
  gemini_enabled: boolean;
  openai_enabled: boolean;
  claude_code_path?: string;
  ollama_path?: string;
  gemini_path?: string;
  openai_path?: string;
  last_update_check?: string;
}

export interface TelemetrySettings {
  enabled: boolean;
}

export interface GlobalSettings {
  defaultModel: string;
  theme: string;
  notificationsEnabled: boolean;
  projectsPath?: string;
  activeProvider: ProviderType;
  ollama: OllamaConfig;
  claude: ClaudeConfig;
  hosted: HostedConfig;
  geminiCli: GeminiCliConfig;
  openAiCli: OpenAiCliConfig;
  liteLlm: LiteLlmConfig;
  modelRouter?: ModelRouterConfig;
  customClis: CustomCliConfig[];
  mcpServers: McpServerConfig[];
  artifactTemplates?: Record<string, string>;
  costBudget?: CostBudget;
  autoEscalateThreshold: number;
  budgetWarningThreshold: number;
  selectedProviders: string[];
  enableAiAutocomplete?: boolean;
  lastProjectId?: string;
  channelConfig?: ChannelConfig;
  telemetry?: TelemetrySettings;
  autoTokenSaverEnabled?: boolean;
  voiceInput?: VoiceInputSettings;
}

export interface Comment {
  id: string;
  text: string;
  anchorText: string;
  anchorIndex: number;
  context?: string;
  status: 'open' | 'resolved';
  createdAt: string;
  resolvedAt?: string;
  resolvedBy?: 'user' | 'ai';
}

export type SilentLearnerState = 'off' | 'observing' | 'distilling' | 'memory_ready' | 'paused';

export interface SilentLearnerMemoryPack {
  name: string;
  packType: string;
  eventCount: number;
  relevanceScore: number;
}

export interface SilentLearnerFinding {
  name: string;
  label: string;
  dataClass: string;
  severity: 'critical' | 'high' | 'medium' | 'low' | string;
  matchCount: number;
  source: 'prompt' | 'response' | 'file_path' | string;
  snippets?: string[];
}

export interface SilentLearnerRedactionSummary {
  id: string;
  redactionType: string;
  detail: string | null;
  createdAt: string;
  status?: 'pending' | 'acknowledged' | 'deleted' | string;
  chatFile?: string | null;
  hasRuleInfo?: boolean;
  findings?: SilentLearnerFinding[];
  resolutionAction?: string | null;
  resolvedAt?: string | null;
}

export interface SilentLearnerRedactionChatMessage {
  role: 'user' | 'assistant' | string;
  content: string;
}

export interface SilentLearnerRedactionReview {
  redaction: SilentLearnerRedactionSummary;
  hasRuleInfo: boolean;
  findings: SilentLearnerFinding[];
  detectedInChatFile: SilentLearnerFinding[];
  chatMatchType: 'exact' | 'nearest_fallback' | 'missing' | 'none';
  chatFile: string | null;
  chatFileTimestamp: string | null;
  timeDeltaMs: number | null;
  canDeleteChat: boolean;
  messages: SilentLearnerRedactionChatMessage[];
  redactedMessages: SilentLearnerRedactionChatMessage[];
}

export interface SilentLearnerRedactionResolveResult {
  ok: boolean;
  state: SilentLearnerState;
  action: 'acknowledge' | 'delete_chat';
  chatDeleted: boolean;
  deletedChatFile: string | null;
  eventsForgotten: number;
  status: SilentLearnerStatus;
}

export interface SilentLearnerStatus {
  state: SilentLearnerState;
  sessionsObserved: number;
  qualifyingEvents: number;
  lessonsLearned: number;
  memoryPackCount: number;
  lastUpdated: string | null;
  memoryPacks: SilentLearnerMemoryPack[];
  pauseReason?: 'secret_redacted' | 'error' | null;
  activeRedaction?: SilentLearnerRedactionSummary | null;
  recentRedactions?: SilentLearnerRedactionSummary[];
}

export type SilentLearnerSSEEvent = 
  | { type: 'silent_learner.state_changed'; workspaceId: string; state: SilentLearnerState }
  | { type: 'silent_learner.memory_ready'; workspaceId: string; memoryItemCount: number; sourceSessionCount: number }
  | { type: 'silent_learner.scan_progress'; workspaceId: string; progress: number; detail: string }
  | { type: 'silent_learner.error'; workspaceId: string; errorType: 'redaction_failed' | 'redacted_secret' | 'model_unavailable' | 'optimize_failed' | string };

