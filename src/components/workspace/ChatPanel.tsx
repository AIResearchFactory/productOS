import React, { useState, useRef, useEffect, useCallback } from 'react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Send, Bot, User, Loader2, Terminal, Star, Sparkles, PlusCircle, Play, Wrench, Zap, Plug, Cpu, Square, AlertCircle, Columns, ChevronDown, ChevronRight, X, LayoutDashboard, FileEdit, FileText, Check, ImagePlus } from 'lucide-react';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { appApi } from '@/api/app';
import { telemetryApi, filesApi } from '@/api/server';
import { getArtifactFilePath } from '@/lib/artifacts';
import type { ProviderType, ChatMessage, WorkflowStep, ChatImageAttachmentPayload, ChatAttachmentMeta, GlobalSettings } from '@/api/contracts';
import type { Comment } from '@/api/contracts';
import { useChatAttachments } from '@/hooks/useChatAttachments';
import { useVoiceInput } from '@/hooks/useVoiceInput';
import { ChatAttachmentStrip, MessageAttachmentPreview } from './ChatAttachmentStrip';
import { ChatDropOverlay } from './ChatDropOverlay';
import { VoiceRecorderBar, VoiceRecorderControls } from './VoiceRecorderButton';
import { resolveVisionCapability } from '@/lib/visionCapabilities';
import { Select, SelectContent, SelectGroup, SelectLabel, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import TraceLogs from './TraceLogs';
import { motion, AnimatePresence } from 'framer-motion';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import FileFormDialog from './FileFormDialog';
import ThinkingBlock from './ThinkingBlock';
import MermaidDiagram from '@/components/workspace/MermaidDiagram';
import { useWorkflowGenerator } from '@/hooks/useWorkflowGenerator';
import ApprovalCard, { ConfigAction } from './ApprovalCard';
import { isTokenSaverEnabled, setTokenSaverEnabled } from '@/lib/tokenSaver';
import { extractAndParseJson } from '@/lib/jsonUtils';
import { resolveProjectLink, scrollToAnchor } from '@/lib/projectLinks';
import {
  extractReferencedFiles,
  formatFileMention,
  decodePeekPath,
  replaceFileMentionsWithPeekLinks,
} from '@/lib/fileMentions';

const SAFE_MARKDOWN_PROTOCOL_RE = /^(?:https?:|mailto:|tel:|peek:|project:|#|\/|\.)/i;
function safeMarkdownUrlTransform(url: string): string {
  const trimmed = String(url || '').trim();
  if (!trimmed) return '';
  const collapsed = trimmed.replace(/[\u0000-\u0020]+/g, '');
  if (
    SAFE_MARKDOWN_PROTOCOL_RE.test(collapsed) ||
    !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(collapsed)
  ) {
    return trimmed;
  }
  return '';
}
import ConfirmationDialog from '@/components/ui/ConfirmationDialog';
import { SocraticGrillCard } from './SocraticGrillCard';
import { socraticApi, criticApi } from '@/api/server';
import { trackEvent } from '@/lib/telemetry';
import type { SocraticQuestion, SocraticTurn } from '@/types/socratic';
import ErrorBoundary from '@/components/ui/ErrorBoundary';


interface ChatPanelProps {
  activeProject?: { id: string; name?: string } | null;
  skills?: any[];
  onToggleChat?: () => void;
  workflows?: any[];
  onRunWorkflow?: (workflow: any, parameters?: Record<string, string>) => void;
  onInstallPandoc?: () => Promise<void>;
  layoutMode?: 'split' | 'full' | 'hidden' | 'chat-focused';
  onLayoutModeChange?: (mode: 'split' | 'full' | 'hidden' | 'chat-focused') => void;
}

export const MessageItem = React.memo(({ message, renderContent, onRetry }: { message: any, renderContent: (content: string, isUser: boolean) => any, onRetry?: (id: number, editedText?: string) => void }) => {
  const [isEditing, setIsEditing] = useState(false);
  const [editedText, setEditedText] = useState(message.content || '');

  useEffect(() => {
    setEditedText(message.content || '');
  }, [message.content]);

  const canInlineEdit = message.role === 'user' && message.status === 'error';

  return (
    <motion.div
      initial={{ opacity: 0, y: 10, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ duration: 0.3, ease: "easeOut" }}
      className={`group/item message flex gap-4 w-full min-w-0 ${message.role === 'user' ? 'flex-row-reverse' : 'flex-row'}`}
      data-testid="chat-message"
      data-role={message.role}
    >
      <motion.div
        initial={{ scale: 0 }}
        animate={{ scale: 1 }}
        transition={{ delay: 0.1, type: "spring", stiffness: 300 }}
        className="shrink-0 pt-0.5"
      >
        <Avatar className="h-7 w-7 border border-border shadow-none">
          <AvatarFallback className={
            message.role === 'user'
              ? 'bg-primary/10 text-primary border border-border/50 text-xs font-semibold'
              : 'bg-muted text-muted-foreground border border-border/50 text-xs font-semibold'
          }>
            {message.role === 'user' ? <User className="w-3.5 h-3.5" /> : <Bot className="w-3.5 h-3.5" />}
          </AvatarFallback>
        </Avatar>
      </motion.div>

      <div className={`flex max-w-[88%] sm:max-w-[90%] min-w-0 flex-1 flex-col ${message.role === 'user' ? 'items-end' : 'items-start'}`}>
        <div className={`relative rounded px-3.5 py-2.5 text-xs leading-relaxed w-full min-w-0 max-w-full overflow-hidden ${message.role === 'user'
          ? 'border border-primary/20 bg-primary/5 text-foreground shadow-sm'
          : 'border border-border bg-background text-foreground shadow-sm'
          }`}>
          <div className="w-full min-w-0 max-w-full break-words [overflow-wrap:anywhere] [word-break:break-word] leading-relaxed font-normal">
            {canInlineEdit && isEditing ? (
              <div className="space-y-2">
                <textarea
                  value={editedText}
                  onChange={(e) => setEditedText(e.target.value)}
                  className="w-full min-h-[84px] rounded border border-border bg-muted px-2.5 py-2 text-foreground text-xs focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary"
                />
                <div className="flex justify-end gap-2">
                  <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => { setIsEditing(false); setEditedText(message.content || ''); }}>
                    Cancel
                  </Button>
                  <Button
                    data-testid={`chat-replay-${message.id}`}
                    size="sm"
                    variant="secondary"
                    className="h-7 text-xs gap-1"
                    onClick={() => onRetry?.(message.id, editedText)}
                  >
                    <Zap className="w-3 h-3" /> Replay
                  </Button>
                </div>
              </div>
            ) : (
              <div onClick={() => { if (canInlineEdit) setIsEditing(true); }} className={canInlineEdit ? 'cursor-text' : ''}>
                <MessageAttachmentPreview
                  attachments={message.attachments}
                  attachmentMeta={message.attachmentMeta}
                  isPending={message.status === 'sending'}
                />
                {renderContent(message.content, message.role === 'user')}
              </div>
            )}
          </div>

          {message.status === 'error' && (
            <div className="mt-3 pt-3 border-t border-red-500/20 flex items-center justify-between gap-4">
              <span className="text-2xs text-red-500 font-bold uppercase tracking-wider flex items-center gap-1">
                <AlertCircle className="w-3.5 h-3.5" /> Failed to send
              </span>
              {onRetry && !isEditing && (
                <div className="flex items-center gap-2">
                  {canInlineEdit && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={(e) => { e.stopPropagation(); setIsEditing(true); }}
                      className="h-7 text-xs bg-muted border border-border hover:bg-muted/80 transition-all gap-1.5 px-3 text-foreground"
                    >
                      Edit
                    </Button>
                  )}
                  <Button
                    data-testid={`chat-retry-${message.id}`}
                    size="sm"
                    variant="outline"
                    onClick={(e) => { e.stopPropagation(); onRetry(message.id, message.content); }}
                    className="h-7 text-xs bg-red-500/10 border-red-500/20 hover:bg-red-500 hover:text-white transition-all gap-1.5 px-3"
                  >
                    <Zap className="w-3 h-3" /> Retry Message
                  </Button>
                </div>
              )}
            </div>
          )}
        </div>
        <span className={`text-2xs mt-1 opacity-50 font-bold uppercase tracking-tighter ${message.role === 'user' ? 'text-primary/60 pr-1' : 'text-muted-foreground pl-1'
          }`}>
          {message.timestamp.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
        </span>
      </div>
    </motion.div>
  );
});

export const ToolLogBlock = ({ logs }: { logs: string[] }) => {
  const [isExpanded, setIsExpanded] = useState(false);
  const firstTool = logs.find(l => l.trim().startsWith('[using tool'))?.match(/\[using tool (.*?)\]/)?.[1] || 'Tools';

  return (
    <div className="my-2 rounded border border-border bg-muted/30 overflow-hidden transition-all duration-200">
      <button
        onClick={() => setIsExpanded(!isExpanded)}
        className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-muted/50 transition-colors text-left"
      >
        <div className="p-1 rounded bg-secondary text-primary border border-border">
          <Wrench className="w-3 h-3" />
        </div>
        <div className="flex-1 flex items-center gap-2 overflow-hidden">
          <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider shrink-0">Execution Logs:</span>
          <span className="text-xs font-semibold text-foreground/70 truncate">{firstTool}{logs.length > 1 ? ` (+${logs.length - 1} more)` : ''}</span>
        </div>
        {isExpanded ? (
          <ChevronDown className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
        ) : (
          <ChevronRight className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
        )}
      </button>

      {isExpanded && (
        <div className="px-3 pb-3 pt-1 border-t border-border bg-muted/10">
          <div className="space-y-1 mt-1">
            {logs.map((log, i) => (
              <div key={i} className="flex items-center gap-2 px-2 py-1 rounded bg-secondary border border-border text-[10px] text-muted-foreground font-mono truncate">
                <Terminal className="w-2.5 h-2.5 text-primary/60 shrink-0" />
                <span className="truncate">{log.trim()}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

interface RevisionApprovalCardProps {
  revision: {
    projectId?: string;
    fileName?: string;
    commentIds?: string[];
    original?: string;
    replacement?: string;
    explanation?: string;
  };
  onAccept: () => void;
  onReject: () => void;
}

export function RevisionApprovalCard({ revision, onAccept, onReject }: RevisionApprovalCardProps) {
  const [status, setStatus] = useState<'pending' | 'accepted' | 'rejected'>('pending');

  const handleAccept = () => {
    setStatus('accepted');
    onAccept();
  };

  const handleReject = () => {
    setStatus('rejected');
    onReject();
  };

  const originalContent = typeof revision.original === 'string' ? revision.original : '';
  const replacementContent = typeof revision.replacement === 'string' ? revision.replacement : '';
  const isFullReplace = !originalContent;
  const fileName = revision.fileName || 'Proposed Revision';
  const displayName = fileName.includes('/') ? fileName.split('/').pop() || fileName : fileName;

  return (
    <div className="border border-border/80 bg-background/60 backdrop-blur-md rounded-xl p-4 my-3 shadow-[0_8px_32px_rgba(0,0,0,0.08)] flex flex-col gap-3">
      <div className="flex items-center gap-2 border-b border-border/50 pb-2">
        <div className="p-1 rounded bg-amber-500/10 text-amber-500 border border-amber-500/20">
          <FileEdit className="w-4 h-4" />
        </div>
        <div className="flex-1 min-w-0">
          <h3 className="text-xs font-bold text-foreground truncate">Proposed AI Revision</h3>
          <p className="text-[10px] text-muted-foreground truncate">{displayName}</p>
        </div>
        <span className="text-[9px] uppercase font-bold tracking-wider px-2 py-0.5 rounded-full bg-primary/10 text-primary border border-primary/20">
          {revision.commentIds?.length || 0} {revision.commentIds?.length === 1 ? 'Comment' : 'Comments'}
        </span>
      </div>

      {revision.explanation && (
        <p className="text-xs text-muted-foreground leading-relaxed italic">
          "{revision.explanation}"
        </p>
      )}

      {/* Diff View */}
      <div className="rounded-lg border border-border/50 overflow-hidden text-xs bg-muted/40 font-mono flex flex-col">
        {!isFullReplace && originalContent && (
          <div className="p-2 border-b border-border/30 bg-rose-500/5 text-rose-500 overflow-x-auto whitespace-pre-wrap max-h-40 overflow-y-auto">
            <div className="text-[9px] uppercase font-bold tracking-wider text-rose-500/60 mb-1 select-none">Original Content</div>
            <div className="pl-2 border-l-2 border-rose-500/30">
              {originalContent}
            </div>
          </div>
        )}
        <div className="p-2 bg-emerald-500/5 text-emerald-500 overflow-x-auto whitespace-pre-wrap max-h-40 overflow-y-auto">
          <div className="text-[9px] uppercase font-bold tracking-wider text-emerald-500/60 mb-1 select-none">
            {isFullReplace ? 'Proposed File Content' : 'Proposed Update'}
          </div>
          <div className="pl-2 border-l-2 border-emerald-500/30">
            {replacementContent}
          </div>
        </div>
      </div>

      {status === 'pending' ? (
        <div className="flex gap-2 justify-end pt-1">
          <Button
            size="sm"
            variant="outline"
            onClick={handleReject}
            className="h-8 text-xs gap-1 border-border/60 hover:bg-rose-500/10 hover:text-rose-500"
          >
            <X className="w-3.5 h-3.5" /> Reject Changes
          </Button>
          <Button
            size="sm"
            onClick={handleAccept}
            className="h-8 text-xs gap-1 bg-emerald-600 text-white hover:bg-emerald-500 border-none shadow-sm"
          >
            <Check className="w-3.5 h-3.5" /> Accept Changes
          </Button>
        </div>
      ) : (
        <div className="flex items-center justify-end text-[10px] uppercase tracking-wider font-bold gap-1 mt-1">
          {status === 'accepted' ? (
            <span className="text-emerald-500 flex items-center gap-1">
              <Check className="w-3.5 h-3.5" /> Approved & Applied
            </span>
          ) : (
            <span className="text-rose-500 flex items-center gap-1">
              <X className="w-3.5 h-3.5" /> Rejected
            </span>
          )}
        </div>
      )}
    </div>
  );
}


export default function ChatPanel({ activeProject, skills = [], onToggleChat, workflows = [], onRunWorkflow, onInstallPandoc, layoutMode = 'split', onLayoutModeChange }: ChatPanelProps) {
  const [messages, setMessages] = useState<Array<{
    id: number;
    role: string;
    content: string;
    timestamp: Date;
    status?: 'sending' | 'error' | 'success';
    attachments?: ChatImageAttachmentPayload[];
    attachmentMeta?: ChatAttachmentMeta[];
  }>>([
    {
      id: 1,
      role: 'assistant',
      content: 'Welcome to **ProductOS** — your AI-powered research workspace. I can help you build workflows, analyze competitors, generate reports, and automate repetitive tasks. What would you like to work on?',
      timestamp: new Date()
    }
  ]);
  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [messageQueue, setMessageQueue] = useState<Array<{
    id: number;
    text: string;
    attachments?: ChatImageAttachmentPayload[];
  }>>([]);
  const messageQueueRef = useRef(messageQueue);
  messageQueueRef.current = messageQueue;
  const [activeProvider, setActiveProvider] = useState<ProviderType>('hostedApi');
  const [activeSkillId, setActiveSkillId] = useState<string | undefined>(undefined);
  const [activeSkillParams, _setActiveSkillParams] = useState<Record<string, string> | undefined>(undefined);
  const [showLogs, setShowLogs] = useState(false);
  const [tokenSaverEnabled, setTokenSaverEnabledState] = useState(false);
  const [userPromptCount, setUserPromptCount] = useState(0);
  const [agentResponseCount, setAgentResponseCount] = useState(0);
  const [socraticState, setSocraticState] = useState<{
    active: boolean;
    mode: 'proposal' | 'interrogation';
    artifactType: 'prd' | 'roadmap' | 'user_story' | 'presentation' | string;
    topic: string;
    step: number;
    totalSteps: number;
    questions: SocraticQuestion[];
    answeredTurns: SocraticTurn[];
    originalPrompt: string;
    startTime?: number;
  } | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const { toast } = useToast();

  const [isAgentRunning, setIsAgentRunning] = useState(false);
  const [agentStartedAt, setAgentStartedAt] = useState<number | null>(null);
  const [agentLastTrace, setAgentLastTrace] = useState<string>('');
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  const runIdRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);
  const activeAssistantMessageIdRef = useRef<number | null>(null);
  const activeUserMessageIdRef = useRef<number | null>(null);
  const activeSendRequestRef = useRef<number | null>(null);
  const isBackgroundRunRef = useRef(false);
  const pendingIdleEventRef = useRef<{ runId: number; payload: any } | null>(null);
  const reconcileBackgroundCompletionRef = useRef<(payload: any | null, expectedRunId: number, fallbackUserMessageId?: number) => Promise<void>>(async () => {});
  const providerSettingsReqIdRef = useRef(0);
  const activeProjectRef = useRef(activeProject);
  const isLoadingRef = useRef(isLoading);

  useEffect(() => {
    activeProjectRef.current = activeProject;
  }, [activeProject]);

  useEffect(() => {
    isLoadingRef.current = isLoading;
  }, [isLoading]);

  // Track elapsed execution time when agent is running or loading
  useEffect(() => {
    if (!isAgentRunning && !isLoading) {
      setElapsedSeconds(0);
      return;
    }
    const interval = setInterval(() => {
      if (agentStartedAt) {
        setElapsedSeconds(Math.max(0, Math.floor((Date.now() - agentStartedAt) / 1000)));
      } else {
        setElapsedSeconds(prev => prev + 1);
      }
    }, 1000);
    return () => clearInterval(interval);
  }, [isAgentRunning, isLoading, agentStartedAt]);

  const formatElapsed = (sec: number) => {
    const mins = Math.floor(sec / 60);
    const s = sec % 60;
    return mins > 0 ? `${mins}m ${s}s` : `${s}s`;
  };

  // Check if an agent is already actively executing on the backend for this project
  useEffect(() => {
    let isMounted = true;
    const checkStatus = async () => {
      try {
        const status = await appApi.getAgentStatus(activeProject?.id);
        if (isMounted && status?.isRunning) {
          isLoadingRef.current = true;
          isBackgroundRunRef.current = true;
          setIsLoading(true);
          setIsAgentRunning(true);
          if (status.run?.startedAt) {
            setAgentStartedAt(status.run.startedAt);
          }
          if (status.run?.lastTrace) {
            setAgentLastTrace(status.run.lastTrace);
          }
        }
      } catch (err) {
        // Ignore polling error
      }
    };
    checkStatus();
    return () => {
      isMounted = false;
    };
  }, [activeProject?.id]);

  // File Extraction State
  const [fileDialogOpen, setFileDialogOpen] = useState(false);
  const [selectedText, setSelectedText] = useState('');
  const [projectFiles, setProjectFiles] = useState<string[]>([]);
  const [showFileSuggestions, setShowFileSuggestions] = useState(false);
  const [fileSuggestions, setFileSuggestions] = useState<string[]>([]);
  const [cursorPos, setCursorPos] = useState(0);
  const [showNewChatConfirm, setShowNewChatConfirm] = useState(false);
  const autoScrollRef = useRef(true);
  const lastScrollTop = useRef(0);

  const providerLabels: Record<string, string> = {
    'hostedApi': 'Claude API',
    'ollama': 'Ollama Local',
    'claudeCode': 'Claude Code CLI',
    'geminiCli': 'Google',
    'openAiCli': 'OpenAI',
    'liteLlm': 'LiteLLM Router',
    'autoRouter': 'Auto-Router (Rules)'
  };

  const [availableProviders, setAvailableProviders] = useState<ProviderType[]>([]);
  const [globalSettings, setGlobalSettings] = useState<GlobalSettings | null>(null);
  const [ollamaApiVisionSupport, setOllamaApiVisionSupport] = useState<boolean | null>(null);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const dragCounterRef = useRef(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const {
    attachments: stagedAttachments,
    readyAttachments,
    isProcessing: isProcessingAttachments,
    addFiles: addImageFiles,
    removeAttachment,
    clearAttachments,
    toPayloads: toAttachmentPayloads,
  } = useChatAttachments({
    onReject: (title, description) => {
      toast({ title, description, variant: 'destructive' });
    },
  });

  const voiceInput = useVoiceInput({
    settings: globalSettings,
    activeProjectId: activeProject?.id,
    onTranscriptReady: (transcript, meta) => {
      setInput((prev) => {
        if (!prev.trim()) return transcript;
        return `${prev.trimEnd()} ${transcript}`;
      });
      telemetryApi.track('chat.voice_dictated', { mode: meta.mode, locale: meta.locale });
      setTimeout(() => textareaRef.current?.focus(), 0);
    },
    onError: (msg) => {
      toast({ title: 'Voice Dictation', description: msg, variant: 'destructive' });
    },
  });

  const resetChat = useCallback(async () => {
    // Invalidate active run generation id & refs so pending callbacks/deltas/finally are ignored
    const currentRunId = ++runIdRef.current;
    activeSendRequestRef.current = null;
    isBackgroundRunRef.current = false;
    pendingIdleEventRef.current = null;
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    activeAssistantMessageIdRef.current = null;
    activeUserMessageIdRef.current = null;

    if (isLoadingRef.current) {
      try {
        await appApi.stopAgentExecution(activeProjectRef.current?.id);
      } catch (err) {
        console.error('Failed to stop agent execution during chat reset:', err);
      }
    }

    isLoadingRef.current = false;
    setInput('');
    setMessageQueue([]);
    clearAttachments();
    voiceInput.cancelRecording();
    setMessages([]);
    setIsLoading(false);
    return currentRunId;
  }, [clearAttachments, voiceInput.cancelRecording]);

  const resetChatRef = useRef(resetChat);
  useEffect(() => {
    resetChatRef.current = resetChat;
  }, [resetChat]);

  useEffect(() => {
    if (activeProvider !== 'ollama') {
      setOllamaApiVisionSupport(null);
      return;
    }
    let cancelled = false;
    const modelName = globalSettings?.ollama?.model || '';
    appApi.checkVisionCapabilities('ollama', modelName)
      .then((res) => {
        if (!cancelled) {
          setOllamaApiVisionSupport(typeof res?.supported === 'boolean' ? res.supported : null);
        }
      })
      .catch(() => {
        if (!cancelled) setOllamaApiVisionSupport(null);
      });
    return () => {
      cancelled = true;
    };
  }, [activeProvider, globalSettings?.ollama?.model]);

  const visionCapability = resolveVisionCapability({
    provider: activeProvider,
    settings: globalSettings,
    ollamaApiSupport: ollamaApiVisionSupport,
  });

  // Clear staged temporary images and cancel voice capture when switching projects
  const prevProjectIdRef = useRef<string | undefined>(activeProject?.id);
  useEffect(() => {
    if (prevProjectIdRef.current !== activeProject?.id) {
      prevProjectIdRef.current = activeProject?.id;
      clearAttachments();
      setMessageQueue([]);
      voiceInput.cancelRecording();
    }
  }, [activeProject?.id, clearAttachments, voiceInput.cancelRecording]);

  // Reset drag overlay cleanly if chat becomes hidden or drag ends outside window
  useEffect(() => {
    if (layoutMode === 'hidden') {
      dragCounterRef.current = 0;
      setIsDraggingFiles(false);
    }
  }, [layoutMode]);

  useEffect(() => {
    const resetDrag = () => {
      dragCounterRef.current = 0;
      setIsDraggingFiles(false);
    };
    window.addEventListener('dragend', resetDrag);
    window.addEventListener('blur', resetDrag);
    return () => {
      window.removeEventListener('dragend', resetDrag);
      window.removeEventListener('blur', resetDrag);
    };
  }, []);

  useEffect(() => {
    setTokenSaverEnabledState(isTokenSaverEnabled());
  }, []);

  useEffect(() => {
    // Auto-enable Token Saver after 2 user prompts and 2 agent responses
    if (userPromptCount >= 2 && agentResponseCount >= 2 && globalSettings?.autoTokenSaverEnabled !== false) {
      if (!tokenSaverEnabled) {
        setTokenSaverEnabled(true);
        setTokenSaverEnabledState(true);
        toast({
          title: 'Token Saver Enabled',
          description: 'Optimizing context usage for this conversation.',
        });
      }
    }
  }, [userPromptCount, agentResponseCount, globalSettings, tokenSaverEnabled, toast]);

  const loadProviderSettings = useCallback(async () => {
    const reqId = ++providerSettingsReqIdRef.current;
    let activeP: ProviderType | undefined;

    const settingsPromise = appApi.getGlobalSettings().then((settings) => {
      if (reqId !== providerSettingsReqIdRef.current) return settings;

      // Normalize activeProvider if it has double prefix
      let normalizedActive = settings.activeProvider;
      if (normalizedActive?.startsWith('custom-custom-')) {
        normalizedActive = normalizedActive.replace('custom-custom-', 'custom-') as ProviderType;
      }
      activeP = normalizedActive;

      setGlobalSettings(settings);
      if (normalizedActive) {
        setActiveProvider(normalizedActive);
        setAvailableProviders((prev) => (prev.includes(normalizedActive!) ? prev : [...prev, normalizedActive!]));
      }
      return settings;
    });

    const providersPromise = appApi.listAvailableProviders();

    try {
      const [settingsResult, providersResult] = await Promise.allSettled([settingsPromise, providersPromise]);
      if (reqId !== providerSettingsReqIdRef.current) return;

      const settings = settingsResult.status === 'fulfilled' ? settingsResult.value : null;
      const providers = providersResult.status === 'fulfilled' ? providersResult.value : [];

      if (settingsResult.status === 'rejected') {
        console.error('Failed to load global settings:', settingsResult.reason);
      }
      if (providersResult.status === 'rejected') {
        console.error('Failed to load available providers:', providersResult.reason);
      }

      const providerOptions = activeP && !providers.includes(activeP)
        ? [...providers, activeP]
        : providers;

      if (providersResult.status === 'fulfilled' || activeP) {
        setAvailableProviders(providerOptions);
      }

      // Filter providers by selection logic. Preserve a configured active provider
      // even when it is not auto-detected yet (for example Ollama can be
      // reachable without the ollama CLI binary on PATH).
      const filtered = providerOptions.filter(p =>
        p === activeP ||
        !settings?.selectedProviders ||
        settings.selectedProviders.length === 0 ||
        settings.selectedProviders.includes(p) ||
        p === 'hostedApi' // Baseline fallback
      );

      if (!activeP && filtered.length > 0) {
        setActiveProvider(filtered[0]);
      }
    } catch (err) {
      console.error('Failed to load initial settings:', err);
    }
  }, []);

  // Load settings on mount
  useEffect(() => {
    loadProviderSettings();
  }, [loadProviderSettings]);

  // Keep the chat provider selector in sync when appApi.switchProvider is used
  // outside this component (for example by E2E setup or settings shortcuts).
  useEffect(() => {
    const handleProviderSwitched = (event: Event) => {
      const providerType = (event as CustomEvent<{ providerType?: ProviderType }>).detail?.providerType;
      if (providerType) {
        setActiveProvider(providerType);
      }
    };

    window.addEventListener('productos:provider-switched', handleProviderSwitched);
    return () => window.removeEventListener('productos:provider-switched', handleProviderSwitched);
  }, []);

  // Reload providers whenever global settings are saved (e.g. after adding a custom CLI)
  useEffect(() => {
    const handleSettingsChanged = () => {
      loadProviderSettings();
    };
    window.addEventListener('productos:settings-changed', handleSettingsChanged);
    return () => window.removeEventListener('productos:settings-changed', handleSettingsChanged);
  }, [loadProviderSettings]);

  // ...

  const [projectWorkflows, setProjectWorkflows] = useState<any[]>([]);
  const [showWorkflowSuggestions, setShowWorkflowSuggestions] = useState(false);
  const [workflowSuggestions, setWorkflowSuggestions] = useState<any[]>([]);

  const { generateWorkflow } = useWorkflowGenerator();

  // ... (existing state)

  const activeProjectIdRef = useRef<string | undefined>(activeProject?.id);
  activeProjectIdRef.current = activeProject?.id;
  const refreshFilesSeqRef = useRef(0);

  const refreshProjectFiles = useCallback(async (projectId?: string) => {
    const seq = ++refreshFilesSeqRef.current;
    const targetId = projectId || activeProjectIdRef.current;
    if (!targetId || targetId === 'new-project' || targetId.startsWith('draft-')) return;
    try {
      const [files, artifacts] = await Promise.all([
        appApi.getProjectFiles(targetId),
        appApi.listArtifacts(targetId),
      ]);
      if (refreshFilesSeqRef.current !== seq || activeProjectIdRef.current !== targetId) return;
      const artifactPaths = artifacts.map(a => getArtifactFilePath(a));
      const fileOnlyPaths = files.filter((f: string) => !f.endsWith('/'));
      setProjectFiles(Array.from(new Set([...fileOnlyPaths, ...artifactPaths])));
    } catch (err) {
      console.error(err);
    }
  }, []);

  useEffect(() => {
    void refreshProjectFiles(activeProject?.id);
    return () => {
      refreshFilesSeqRef.current += 1;
    };
  }, [activeProject?.id, refreshProjectFiles]);

  useEffect(() => {
    const handleProjectFilesChanged = (event: Event) => {
      const detail = (event as CustomEvent<{ projectId?: string }>).detail;
      if (!detail?.projectId || detail.projectId === activeProjectIdRef.current) {
        void refreshProjectFiles(activeProjectIdRef.current);
      }
    };
    window.addEventListener('productos:project-files-changed', handleProjectFilesChanged);
    return () => window.removeEventListener('productos:project-files-changed', handleProjectFilesChanged);
  }, [refreshProjectFiles]);

  // Deterministic test hook for E2E: inject a failed user message to validate retry UX.
  useEffect(() => {
    const handler = (event: Event) => {
      const customEvent = event as CustomEvent<{ content?: string }>;
      const content = customEvent.detail?.content || 'Injected failed message for retry test';
      setMessages(prev => [...prev, {
        id: Date.now(),
        role: 'user',
        content,
        timestamp: new Date(),
        status: 'error'
      }]);
    };

    window.addEventListener('productos:test-inject-chat-error', handler as EventListener);
    return () => window.removeEventListener('productos:test-inject-chat-error', handler as EventListener);
  }, []);

  const handleApproveConfig = useCallback(async (action: ConfigAction) => {
    try {
      switch (action.type) {
        case 'create_workflow': {
          if (!activeProject?.id) throw new Error('No active product. Please create or select a product first.');
          // FIX(F7): Build the complete workflow object with steps included and save directly.
          // Previously called createWorkflow (which saves with empty steps and fails backend
          // validation: "workflow must have at least one step"), then assigned steps and saved again.
          const workflowId = action.payload.name
            .toLowerCase()
            .replace(/\s+/g, '-')
            .replace(/[^a-z0-9-_]/g, '');
          const now = new Date().toISOString();

          // FIX: Normalize steps in case they were proposed flat by the AI or have empty strings
          const normalizedSteps = (action.payload.steps || []).map((s: any) => {
            // If the step is already properly nested, just clean up empty strings
            if (s.config && typeof s.config === 'object') {
              const cleanedConfig = Object.fromEntries(
                Object.entries(s.config).filter(([_, v]) => v !== "" && v !== null)
              );

              // Smart resolution for nested skill_name_ref
              if (skills && Array.isArray(skills)) {
                const matched = skills.find(sk =>
                  sk.id === (cleanedConfig.skill_id || s.skill_id) ||
                  sk.name.toLowerCase() === (cleanedConfig.skill_name_ref || s.skill_name_ref || "").toLowerCase() ||
                  sk.id === (cleanedConfig.skill_name_ref || s.skill_name_ref)
                );
                if (matched) cleanedConfig.skill_id = matched.id;
              }

              return { ...s, config: cleanedConfig };
            }

            // Otherwise, it's a flat object (common in some AI outputs)
            // Separate common step fields from config fields
            const { id, name, step_type, depends_on, ...rest } = s;

            // Map skill_name_ref to skill_id for config with smart matching
            let resolvedSkillId = rest.skill_id;
            if (skills && Array.isArray(skills)) {
              const matched = skills.find(sk =>
                sk.id === resolvedSkillId ||
                sk.name.toLowerCase() === (rest.skill_name_ref || "").toLowerCase() ||
                sk.id === rest.skill_name_ref
              );
              if (matched) resolvedSkillId = matched.id;
            }

            // Extract booleans
            const parallel = rest.parallel === true || rest.parallel === 'true';

            // Ensure common StepConfig fields are included.
            // If they are missing but type is subagent, provide reasonable defaults.
            const isSubAgent = (step_type || 'agent').toLowerCase() === 'subagent';

            const cleanedConfig: any = {
              skill_id: resolvedSkillId,
              parallel: parallel,
              parameters: rest.parameters || {},
              output_pattern: rest.output_pattern || (isSubAgent ? 'results/{item}.md' : undefined),
              context: rest.context || (isSubAgent ? 'fork' : undefined)
            };

            // Move other fields into config (if they are known StepConfig fields)
            const stepConfigFields = [
              'timeout', 'continue_on_error', 'max_retries', 'source_type',
              'source_value', 'output_file', 'input_files', 'items_source',
              'artifact_type', 'artifact_title'
            ];

            stepConfigFields.forEach(field => {
              if (rest[field] !== undefined && rest[field] !== "" && rest[field] !== null) {
                cleanedConfig[field] = rest[field];
              }
            });

            // Ensure parameters are preserved even in flat structures
            const reservedKeys = ['id', 'name', 'step_type', 'depends_on', 'skill_id', 'skill_name_ref', 'parallel', 'parameters', 'output_pattern', 'context', ...stepConfigFields];
            if (Object.keys(rest).some(k => !reservedKeys.includes(k))) {
              const extraParams = Object.fromEntries(
                Object.entries(rest).filter(([k]) => !reservedKeys.includes(k))
              );
              cleanedConfig.parameters = { ...cleanedConfig.parameters, ...extraParams };
            }

            return {
              id: id || `step_${Math.random().toString(36).substr(2, 9)}`,
              name: name || 'Untitled Step',
              step_type: (step_type || 'agent').toLowerCase(),
              depends_on: depends_on || [],
              config: cleanedConfig
            };
          });

          const fullWorkflow = {
            id: workflowId,
            project_id: activeProject.id,
            name: action.payload.name,
            description: action.payload.description || `Generated from chat`,
            steps: normalizedSteps,
            version: '1.0.0',
            created: now,
            updated: now,
            notify_on_completion: false,
          };
          await appApi.saveWorkflow(fullWorkflow);
          // FIX(F4): Refresh workflow list so newly created workflows show in sidebar immediately
          const updatedWorkflows = await appApi.getProjectWorkflows(activeProject.id);
          setProjectWorkflows(updatedWorkflows);
          toast({ title: '✅ Workflow Created', description: action.payload.name });
          return fullWorkflow;
        }
        case 'create_skill': {
          await appApi.createSkill(action.payload.name, action.payload.description || '', action.payload.template, action.payload.category || '');
          toast({ title: '✅ Skill Created', description: action.payload.name });
          break;
        }
        case 'install_mcp': {
          await appApi.addMcpServer({ id: action.payload.id, name: action.payload.name, description: action.payload.description, command: action.payload.command, args: action.payload.args, enabled: true });
          toast({ title: '✅ MCP Server Installed', description: action.payload.name });
          break;
        }
        case 'configure_llm': {
          setActiveProvider(action.payload.provider as ProviderType);
          const settings = await appApi.getGlobalSettings();
          settings.activeProvider = action.payload.provider;
          await appApi.saveGlobalSettings(settings);
          toast({ title: '✅ LLM Configured', description: `Switched to ${action.payload.label}` });
          break;
        }
        case 'install_pandoc': {
          if (onInstallPandoc) {
            await onInstallPandoc();
          } else {
            // Fallback: manually run brew install pandoc if possible or just show toast
            // Real implementation should be on the backend
            toast({ title: 'Installing Pandoc', description: 'Starting installation via homebrew...' });
          }
          break;
        }
      }
    } catch (err: any) {
      const errMsg = err?.message || (typeof err === 'string' ? err : JSON.stringify(err)) || 'Unknown error';
      toast({ title: 'Configuration Failed', description: errMsg, variant: 'destructive' });
      throw err;
    }
  }, [activeProject, toast, onInstallPandoc]);

  // ... (renderMessageContent logic)
  const renderMessageContent = useCallback((content: string, isUser: boolean = false) => {
    const markdownComponents = {
      a: ({ href, children, ...props }: any) => {
        if (!href) return <span {...props}>{children}</span>;

        if (href.startsWith('peek://')) {
          const filePath = decodePeekPath(href.replace('peek://', ''));
          return (
            <button
              onClick={() => {
                window.dispatchEvent(new CustomEvent('productos:chat-peek-file', {
                  detail: { fileName: filePath }
                }));
              }}
              className="text-primary hover:underline font-bold inline-flex items-center gap-1 bg-primary/10 border border-primary/20 rounded px-1.5 py-0.5 max-w-full truncate"
              style={{ cursor: 'pointer' }}
            >
              <FileText className="w-3 h-3 inline shrink-0 text-primary" />
              <span className="truncate">{children}</span>
            </button>
          );
        }

        const resolved = resolveProjectLink(href, undefined, (activeProject as any)?.documents?.map((d: any) => d.name || d.id));
        if (resolved.type === 'peek' && resolved.fileName) {
          return (
            <button
              onClick={() => {
                window.dispatchEvent(new CustomEvent('productos:chat-peek-file', {
                  detail: { fileName: resolved.fileName }
                }));
              }}
              className="text-primary hover:underline font-bold inline-flex items-center gap-1 bg-primary/10 border border-primary/20 rounded px-1.5 py-0.5 max-w-full truncate"
              style={{ cursor: 'pointer' }}
            >
              <FileText className="w-3 h-3 inline shrink-0 text-primary" />
              <span className="truncate">{children}</span>
            </button>
          );
        }

        if (resolved.type === 'document' && resolved.fileName) {
          return (
            <button
              onClick={() => {
                window.dispatchEvent(new CustomEvent('productos:open-document', {
                  detail: { fileName: resolved.fileName, hash: resolved.hash }
                }));
              }}
              className="text-primary hover:underline font-bold inline-flex items-center gap-1 bg-primary/10 border border-primary/20 rounded px-1.5 py-0.5 max-w-full truncate"
              style={{ cursor: 'pointer' }}
              title={`Open ${resolved.fileName} in project tab`}
            >
              <FileText className="w-3 h-3 inline shrink-0 text-primary" />
              <span className="truncate">{children}</span>
            </button>
          );
        }

        if (resolved.type === 'anchor' && resolved.hash) {
          return (
            <button
              onClick={() => scrollToAnchor(resolved.hash!)}
              className="text-primary hover:underline font-medium inline-flex items-center gap-0.5"
              style={{ cursor: 'pointer' }}
            >
              <span>{children}</span>
            </button>
          );
        }

        if (resolved.type === 'external' && resolved.url) {
          const safeUrl = safeMarkdownUrlTransform(resolved.url);
          if (!safeUrl) {
            return <span {...props}>{children}</span>;
          }
          return (
            <a
              href={safeUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="text-primary underline break-words [overflow-wrap:anywhere] [word-break:break-word]"
              {...props}
            >
              {children}
            </a>
          );
        }

        return <span {...props}>{children}</span>;
      },
      p: ({ children }: any) => (
        <p className="mb-2 last:mb-0 leading-relaxed break-words [overflow-wrap:anywhere] [word-break:break-word] max-w-full min-w-0">
          {children}
        </p>
      ),
      hr: () => (
        <hr className="my-3 border-t border-border/80 max-w-full" />
      ),
      ul: ({ children }: any) => (
        <ul className="list-disc pl-5 my-2 space-y-1 max-w-full min-w-0 break-words [overflow-wrap:anywhere] [word-break:break-word]">
          {children}
        </ul>
      ),
      ol: ({ children }: any) => (
        <ol className="list-decimal pl-5 my-2 space-y-1 max-w-full min-w-0 break-words [overflow-wrap:anywhere] [word-break:break-word]">
          {children}
        </ol>
      ),
      li: ({ children }: any) => (
        <li className="leading-relaxed break-words [overflow-wrap:anywhere] [word-break:break-word] max-w-full min-w-0">
          {children}
        </li>
      ),
      pre: ({ children }: any) => {
        const child = Array.isArray(children) ? children[0] : children;
        if (child && child.props && (child.props.isMermaid || child.props.className?.includes('language-mermaid'))) {
          return <>{children}</>;
        }
        return (
          <div className="my-2 max-w-full overflow-x-auto rounded bg-muted/60 p-3 text-xs border border-border/50">
            <pre className="whitespace-pre-wrap break-words [overflow-wrap:anywhere] [word-break:break-word]">
              {children}
            </pre>
          </div>
        );
      },
      code: ({ className, children, ...props }: any) => {
        const match = /language-(\w+)/.exec(className || '');
        if (match && match[1] === 'mermaid') {
          const codeString = Array.isArray(children) ? children.join('') : String(children || '');
          return <MermaidDiagram code={codeString.trim()} isMermaid={true} />;
        }
        const isBlock = Boolean(match);
        if (!isBlock) {
          return (
            <code className="bg-muted/60 px-1 py-0.5 rounded text-2xs font-mono break-words [overflow-wrap:anywhere] [word-break:break-word]" {...props}>
              {children}
            </code>
          );
        }
        return (
          <code className={`${className || ''} font-mono text-2xs break-words [overflow-wrap:anywhere] [word-break:break-word]`} {...props}>
            {children}
          </code>
        );
      },
      table: ({ children }: any) => (
        <div className="my-3 max-w-full overflow-x-auto rounded border border-border">
          <table className="w-full text-left text-xs border-collapse">
            {children}
          </table>
        </div>
      ),
      blockquote: ({ children }: any) => (
        <blockquote className="border-l-2 border-primary/50 pl-3 italic my-2 text-muted-foreground break-words [overflow-wrap:anywhere] [word-break:break-word]">
          {children}
        </blockquote>
      )
    };

    // Split by thinking tags, workflow suggestions, config proposals, and revision proposals
    // Supporting both closed and unclosed tags at the end of the text/stream
    const parts = content.split(/(\<thinking\s*\>[\s\S]*?(?:\<\/thinking\s*\>|$)\n?|\<SUGGEST_WORKFLOW\s*\>[\s\S]*?(?:\<\/SUGGEST_WORKFLOW\s*\>|$)\n?|\<PROPOSE_CONFIG\s*\>[\s\S]*?(?:\<\/PROPOSE_CONFIG\s*\>|$)\n?|\<SAVE_WORKFLOW\s*\>[\s\S]*?(?:\<\/SAVE_WORKFLOW\s*\>|$)\n?|\<PROPOSE[D]?_REVISION\s*\>[\s\S]*?(?:\<\/PROPOSE[D]?_REVISION\s*\>|$)\n?)/gi);

    return parts.map((part, index) => {
      // SAVE_WORKFLOW tags are intercepted and converted to PROPOSE_CONFIG in handleSend.
      // If one somehow reaches the renderer, suppress it rather than showing raw JSON.
      if (/^\<SAVE_WORKFLOW\s*\>/i.test(part)) {
        return null;
      }

      if (/^\<thinking\s*\>/i.test(part)) {
        const thinkingContent = part
          .replace(/^\<thinking\s*\>/i, '')
          .replace(/\<\/thinking\s*\>$/i, '');
        return <ThinkingBlock key={index} content={thinkingContent} />;
      }

      // Handle CLI tool logs that aren't wrapped in tags (e.g. [using tool ...])
      // We'll treat these as specialized thinking blocks if they appear on their own lines
      if (!isUser && part.includes('[using tool')) {
        const lines = part.split('\n');
        const renderedLines = [];
        let currentText = '';
        let currentLogs: string[] = [];

        const flushLogs = () => {
          if (currentLogs.length > 0) {
            renderedLines.push(<ToolLogBlock key={`logs-${renderedLines.length}`} logs={currentLogs} />);
            currentLogs = [];
          }
        };

        for (const line of lines) {
          const trimmed = line.trim();
          if (trimmed.startsWith('[using tool') || trimmed.startsWith('---') || trimmed.startsWith('@@')) {
            if (currentText) {
              flushLogs();
              renderedLines.push(
                <div key={`text-${renderedLines.length}`} className={`prose prose-sm max-w-none w-full min-w-0 break-words [overflow-wrap:anywhere] [word-break:break-word] leading-relaxed font-medium mb-2 ${isUser ? 'prose-invert' : 'dark:prose-invert'}`}>
                  <ReactMarkdown remarkPlugins={[remarkGfm]} urlTransform={safeMarkdownUrlTransform} components={markdownComponents}>{currentText}</ReactMarkdown>
                </div>
              );
              currentText = '';
            }
            currentLogs.push(line);
          } else {
            if (currentLogs.length > 0) {
              flushLogs();
            }
            currentText += (currentText ? '\n' : '') + line;
          }
        }

        flushLogs();
        if (currentText) {
          renderedLines.push(
            <div key={`text-${renderedLines.length}`} className={`prose prose-sm max-w-none w-full min-w-0 break-words [overflow-wrap:anywhere] [word-break:break-word] leading-relaxed font-medium mb-2 ${isUser ? 'prose-invert' : 'dark:prose-invert'}`}>
              <ReactMarkdown remarkPlugins={[remarkGfm]} urlTransform={safeMarkdownUrlTransform} components={markdownComponents}>{currentText}</ReactMarkdown>
            </div>
          );
        }
        return renderedLines;
      }

      if (/^\<SUGGEST_WORKFLOW\s*\>/i.test(part)) {
        // Suppress if the same message is creating a new workflow — the workflow
        // doesn't exist yet and must be approved via the PROPOSE_CONFIG card first.
        // This also prevents the "Execute" card from flashing during streaming.
        if (content.toLowerCase().includes('<save_workflow')) {
          return null;
        }
        const isTagClosed = /<\/SUGGEST_WORKFLOW\s*>$/i.test(part.trim());
        const isStreaming = isLoading && !isTagClosed;
        try {
          const rawJson = part
            .replace(/^\<SUGGEST_WORKFLOW\s*\>/i, '')
            .replace(/\<\/SUGGEST_WORKFLOW\s*\>$/i, '');
          const data: any = extractAndParseJson(rawJson);
          return (
            <div key={index} className="bg-primary/10 border border-primary/20 rounded-lg p-4 my-2 backdrop-blur-sm">
              <div className="flex items-center gap-2 mb-2">
                <Sparkles className="w-4 h-4 text-primary" />
                <h3 className="text-sm font-bold text-primary">Suggested Workflow</h3>
              </div>
              <div className="text-xs text-muted-foreground mb-3">
                The AI suggests running a workflow with the following configuration:
              </div>
              {data.parameters && Object.keys(data.parameters).length > 0 && (
                <div className="bg-muted rounded p-2.5 mb-3 border border-border">
                  <div className="text-2xs uppercase font-bold text-muted-foreground mb-1">Parameters</div>
                  <pre className="text-xs font-mono text-foreground/80 overflow-x-auto whitespace-pre-wrap">
                    {JSON.stringify(data.parameters, null, 2)}
                  </pre>
                </div>
              )}
              <Button
                size="sm"
                className="w-full sm:w-auto"
                onClick={() => {
                  const targetProjectId = activeProject?.id;
                  if (!targetProjectId) {
                    toast({ title: "No Active Product", description: "Select a product before running a workflow.", variant: "destructive" });
                    return;
                  }
                  if (data.project_id && data.project_id !== targetProjectId) {
                    toast({ title: "Blocked Cross-Project Workflow", description: "Workflow suggestion targets a different project than the active workspace.", variant: "destructive" });
                    return;
                  }
                  if (data.workflow_id) {
                    toast({ title: "Starting Workflow", description: "Initiating workflow execution..." });

                    let safeParams: Record<string, string> = {};
                    if (data.parameters && typeof data.parameters === 'object') {
                      for (const [key, value] of Object.entries(data.parameters)) {
                        if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
                        safeParams[key] = typeof value === 'string' ? value : JSON.stringify(value);
                      }
                    }

                    if (onRunWorkflow) {
                      const workflow = workflows.find(w => w.id === data.workflow_id);
                      if (workflow) {
                        onRunWorkflow(workflow, safeParams);
                        return;
                      }
                    }

                    appApi.executeWorkflow(targetProjectId, data.workflow_id, safeParams)
                      .then(() => toast({ title: "Workflow Started", description: "Workflow execution has begun." }))
                      .catch(err => toast({ title: "Execution Failed", description: err?.message || "Failed to start workflow", variant: "destructive" }));
                  }
                }}
              >
                <Play className="w-3.5 h-3.5 mr-2" />
                Execute Workflow
              </Button>
            </div>
          );
        } catch (e) {
          if (isStreaming) {
            return (
              <div key={index} className="flex items-center gap-2 p-3 my-2 rounded-lg border border-primary/20 bg-primary/5 text-xs text-muted-foreground animate-pulse">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-primary shrink-0" />
                <span>Generating workflow suggestion...</span>
              </div>
            );
          }
          console.warn("Failed to parse suggest workflow tag", e);
          return <div key={index} className="text-red-500 text-xs">Error parsing workflow suggestion</div>;
        }
      }

      if (/^\<PROPOSE_CONFIG\s*\>/i.test(part)) {
        const isTagClosed = /<\/PROPOSE_CONFIG\s*>$/i.test(part.trim());
        const isStreaming = isLoading && !isTagClosed;
        if (isStreaming) {
          return (
            <div key={index} className="flex items-center gap-2 p-3 my-2 rounded-lg border border-primary/20 bg-primary/5 text-xs text-muted-foreground animate-pulse">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-primary shrink-0" />
              <span>Generating configuration proposal...</span>
            </div>
          );
        }
        try {
          const rawJson = part
            .replace(/^\<PROPOSE_CONFIG\s*\>/i, '')
            .replace(/\<\/PROPOSE_CONFIG\s*\>$/i, '');
          const action: ConfigAction = extractAndParseJson(rawJson);
          return (
            <ErrorBoundary key={index} fallbackTitle="Error displaying approval card">
              <ApprovalCard
                action={action}
                onApprove={handleApproveConfig}
                onReject={() => toast({ title: 'Configuration rejected' })}
                onExecute={onRunWorkflow}
              />
            </ErrorBoundary>
          );
        } catch (e) {
          console.warn('Failed to parse config proposal', e);
          return <div key={index} className="text-red-500 text-xs">Error parsing configuration proposal</div>;
        }
      }

      if (/^\<PROPOSE[D]?_REVISION\s*\>/i.test(part)) {
        if (isUser) {
          return <pre key={index} className="text-xs p-2 bg-muted rounded font-mono">{part}</pre>;
        }
        const isTagClosed = /<\/(PROPOSE[D]?_REVISION)\s*>$/i.test(part.trim());
        const isStreaming = isLoading && !isTagClosed;

        if (isStreaming) {
          return (
            <div key={index} className="flex items-center gap-2 p-3 my-2 rounded-lg border border-primary/20 bg-primary/5 text-xs text-muted-foreground animate-pulse">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-primary shrink-0" />
              <span>Generating revision proposal...</span>
            </div>
          );
        }

        const rawJson = part
          .replace(/^\<PROPOSE[D]?_REVISION\s*\>/i, '')
          .replace(/\<\/PROPOSE[D]?_REVISION\s*\>$/i, '');
        try {
          const revision: any = extractAndParseJson(rawJson);

          // Normalize comment IDs (support both commentIds and commentId)
          const rawCommentIds = revision.commentIds || revision.commentId;
          const normalizedCommentIds = Array.isArray(rawCommentIds)
            ? rawCommentIds
            : (rawCommentIds ? [rawCommentIds] : []);

          let resolvedFileName = revision.fileName || revision.filename || revision.file || revision.filePath || revision.path || '';
          if (!resolvedFileName) {
            for (let i = messages.length - 1; i >= 0; i--) {
              const fileMatch = messages[i].content?.match(/(?:on|in) file ["']([^"']+)["']/i);
              if (fileMatch) {
                resolvedFileName = fileMatch[1];
                break;
              }
            }
          }

          const resolvedProjectId = activeProject?.id || '';

          const updatedRevision = {
            ...revision,
            projectId: resolvedProjectId,
            fileName: resolvedFileName,
            original: typeof revision.original === 'string' ? revision.original : (revision.original != null ? String(revision.original) : ''),
            replacement: typeof revision.replacement === 'string' ? revision.replacement : (revision.replacement != null ? String(revision.replacement) : ''),
            commentIds: normalizedCommentIds
          };

          return (
            <ErrorBoundary key={index} fallbackTitle="Error displaying revision card">
              <RevisionApprovalCard
                revision={updatedRevision}
                onAccept={async () => {
                  try {
                    if (!updatedRevision.fileName) {
                      toast({ title: "Failed to Apply Revision", description: "File path could not be determined.", variant: "destructive" });
                      return;
                    }
                    if (!updatedRevision.projectId) {
                      toast({ title: "Failed to Apply Revision", description: "Project ID could not be determined.", variant: "destructive" });
                      return;
                    }
                    if (revision.projectId && revision.projectId !== updatedRevision.projectId) {
                      toast({ title: "Blocked Cross-Project Revision", description: "Revision targets a different product than the active workspace.", variant: "destructive" });
                      return;
                    }
                    let newContent = '';
                    if (updatedRevision.original) {
                      const currentContent = await filesApi.readFile(updatedRevision.projectId, updatedRevision.fileName);
                      if (!currentContent.includes(updatedRevision.original)) {
                        toast({ title: "Revision Out of Date", description: "Original text segment was not found in the file.", variant: "destructive" });
                        return;
                      }
                      newContent = currentContent.replace(updatedRevision.original, () => updatedRevision.replacement);
                    } else {
                      newContent = updatedRevision.replacement;
                    }

                    await filesApi.writeFile(updatedRevision.projectId, updatedRevision.fileName, newContent);

                    // Mark the comments as resolved
                    const currentComments = await filesApi.getComments(updatedRevision.projectId, updatedRevision.fileName);

                    // If commentIds is empty, fallback to auto-resolving matching comments or all comments (on full replacement)
                    let targetCommentIds = [...updatedRevision.commentIds];
                    if (targetCommentIds.length === 0) {
                      if (updatedRevision.original) {
                        // Resolve comments that match or are contained within the original text
                        const matching = currentComments.filter(c =>
                          c.status === 'open' &&
                          (c.anchorText === updatedRevision.original || updatedRevision.original.includes(c.anchorText))
                        );
                        targetCommentIds = matching.map(c => c.id);
                      } else {
                        // Full replacement: resolve all open comments
                        targetCommentIds = currentComments.filter(c => c.status === 'open').map(c => c.id);
                      }
                    }

                    if (targetCommentIds.length > 0) {
                      const updatedComments = currentComments.map(c => {
                        if (targetCommentIds.includes(c.id)) {
                          return {
                            ...c,
                            status: 'resolved' as const,
                            resolvedAt: new Date().toISOString(),
                            resolvedBy: 'ai' as const
                          };
                        }
                        return c;
                      });
                      await filesApi.saveComments(updatedRevision.projectId, updatedRevision.fileName, updatedComments);
                    }

                    toast({ title: "Revision Applied", description: "File successfully updated and comments marked as resolved." });

                    // Dispatch workspace reload or custom reload event
                    window.dispatchEvent(new CustomEvent('productos:file-changed', {
                      detail: { fileName: updatedRevision.fileName }
                    }));
                  } catch (err: any) {
                    toast({ title: "Failed to Apply Revision", description: err.message, variant: "destructive" });
                  }
                }}
                onReject={() => {
                  toast({ title: "Revision Rejected" });
                }}
              />
            </ErrorBoundary>
          );
        } catch (e) {
          if (isStreaming) {
            return (
              <div key={index} className="flex items-center gap-2 p-3 my-2 rounded-lg border border-primary/20 bg-primary/5 text-xs text-muted-foreground animate-pulse">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-primary shrink-0" />
                <span>Generating revision proposal...</span>
              </div>
            );
          }
          console.warn("Failed to parse revision suggestion", e);
          return (
            <div key={index} className="border border-destructive/30 bg-destructive/5 rounded-lg p-3 my-2 text-xs space-y-2">
              <div className="flex items-center gap-2 text-destructive font-medium">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>Error parsing revision proposal</span>
              </div>
              <details className="text-[11px] text-muted-foreground">
                <summary className="cursor-pointer hover:underline">View raw response</summary>
                <pre className="mt-2 p-2 bg-muted/60 rounded overflow-x-auto whitespace-pre-wrap font-mono text-[10px] select-all">
                  {rawJson.trim()}
                </pre>
              </details>
            </div>
          );
        }
      }

      if (!part.trim()) return null;

      // Preprocess part to replace @file with markdown links
      return (
        <div key={index} className={`prose prose-sm max-w-none w-full min-w-0 break-words [overflow-wrap:anywhere] [word-break:break-word] leading-relaxed font-medium mb-2 last:mb-0 ${isUser ? 'prose-invert' : 'dark:prose-invert'}`}>
          <ReactMarkdown
            remarkPlugins={[remarkGfm]}
            urlTransform={safeMarkdownUrlTransform}
            components={markdownComponents}
          >
            {replaceFileMentionsWithPeekLinks(part, projectFiles)}
          </ReactMarkdown>
        </div>
      );
    });
  }, [toast, handleApproveConfig, isLoading, workflows, onRunWorkflow, projectFiles]);

  const handleProviderChange = async (value: string) => {
    const newProvider = value as ProviderType;
    try {
      await appApi.switchProvider(newProvider);
      setActiveProvider(newProvider);

      toast({
        title: 'Provider Switched',
        description: `Now using ${providerLabels[newProvider] || newProvider}`,
      });
    } catch (err) {
      console.error('Failed to switch provider:', err);
      toast({
        title: 'Error',
        description: 'Failed to switch AI provider',
        variant: 'destructive',
      });
    }
  };

  useEffect(() => {
    const scrollToBottom = () => {
      if (scrollRef.current && autoScrollRef.current) {
        const scrollContainer = scrollRef.current.querySelector('[data-radix-scroll-area-viewport]');
        if (scrollContainer) {
          scrollContainer.scrollTo({
            top: scrollContainer.scrollHeight,
            behavior: isLoading ? 'auto' : 'smooth'
          });
        }
      }
    };
    scrollToBottom();
  }, [messages, isLoading]);

  // Handle scroll events to detect if user has scrolled up
  useEffect(() => {
    const viewport = scrollRef.current?.querySelector('[data-radix-scroll-area-viewport]');
    if (!viewport) return;

    const handleScroll = (e: any) => {
      const { scrollTop, scrollHeight, clientHeight } = e.target;
      const isAtBottom = scrollHeight - scrollTop - clientHeight < 50;
      autoScrollRef.current = isAtBottom;
      lastScrollTop.current = scrollTop;
    };

    viewport.addEventListener('scroll', handleScroll);
    return () => viewport.removeEventListener('scroll', handleScroll);
  }, []);

  const handleNewChat = () => {
    telemetryApi.track('ui.button_clicked', { buttonId: 'new_chat', location: 'chat_panel' });
    if (messages.length > 1) {
      setShowNewChatConfirm(true);
    } else {
      confirmNewChat();
    }
  };

  const confirmNewChat = async () => {
    await resetChat();
    setMessages([
      {
        id: Date.now(),
        role: 'assistant',
        content: 'Welcome to **ProductOS** — your AI-powered research workspace. I can help you build workflows, analyze competitors, generate reports, and automate repetitive tasks. What would you like to work on?',
        timestamp: new Date()
      }
    ]);
    toast({
      title: 'New Chat Started',
      description: 'Conversation history cleared.',
    });
    setTokenSaverEnabledState(false);
    setUserPromptCount(0);
    setAgentResponseCount(0);
    setShowNewChatConfirm(false);
  };

  // Listen for external message additions (e.g. from Workspace for Pandoc missing)
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    const setup = async () => {
      unlisten = await appApi.listen('chat:add-message', (event: any) => {
        const payload = event.payload as { role: string; content: string };
        setMessages(prev => [...prev, {
          id: Date.now(),
          role: payload.role,
          content: payload.content,
          timestamp: new Date()
        }]);
      });
    };
    setup();
    return () => { if (unlisten) unlisten(); };
  }, [setMessages]);

  // Listen for external session restoration (e.g. from ResearchLog)
  useEffect(() => {
    let unlisten: (() => void) | undefined;

    const restoreSession = (payload: { messages: ChatMessage[]; chatFile?: string; timestamp?: string }) => {
      if (!payload || !Array.isArray(payload.messages)) return;

      // Invalidate active runs & reset abort controllers if any
      runIdRef.current++;
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
        abortControllerRef.current = null;
      }
      activeAssistantMessageIdRef.current = null;
      activeUserMessageIdRef.current = null;

      const sessionDate = payload.timestamp ? new Date(payload.timestamp) : new Date();
      const restored = payload.messages.map((msg, index) => ({
        id: Date.now() + index,
        role: msg.role,
        content: msg.content,
        timestamp: sessionDate,
        status: 'success' as const
      }));

      setMessages(restored.length > 0 ? restored : [
        {
          id: Date.now(),
          role: 'assistant',
          content: 'Conversation loaded.',
          timestamp: new Date()
        }
      ]);
      setInput('');
      setMessageQueue([]);
      setIsLoading(false);
      autoScrollRef.current = true;

      if (onLayoutModeChange && layoutMode === 'hidden') {
        onLayoutModeChange('split');
      }
    };

    const setup = async () => {
      unlisten = await appApi.listen('chat:load-session', (event: any) => {
        const payload = (event?.payload || event) as { messages: ChatMessage[]; chatFile?: string; timestamp?: string };
        restoreSession(payload);
      });
    };
    setup();

    const handleWindowLoad = (e: Event) => {
      const customEvent = e as CustomEvent<{ messages: ChatMessage[]; chatFile?: string; timestamp?: string }>;
      if (customEvent.detail) {
        restoreSession(customEvent.detail);
      }
    };
    window.addEventListener('chat:load-session', handleWindowLoad);

    return () => {
      if (unlisten) unlisten();
      window.removeEventListener('chat:load-session', handleWindowLoad);
    };
  }, [setMessages, onLayoutModeChange, layoutMode]);

  useEffect(() => {
    const handleChatReference = (e: Event) => {
      const customEvent = e as CustomEvent<{ fileName: string }>;
      if (customEvent.detail?.fileName) {
        const fileRef = formatFileMention(customEvent.detail.fileName);
        setInput(prev => {
          const padding = prev.length > 0 && !prev.endsWith(' ') ? ' ' : '';
          return `${prev}${padding}${fileRef} `;
        });

        // Focus on textarea
        const textarea = document.querySelector('textarea');
        if (textarea) {
          textarea.focus();
        }
      }
    };
    window.addEventListener('productos:chat-reference-file', handleChatReference);
    return () => window.removeEventListener('productos:chat-reference-file', handleChatReference);
  }, []);



  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (showFileSuggestions && fileSuggestions.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        // Handle selection scrolling? For now just simple
      } else if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        handleSelectSuggestion(fileSuggestions[0], 'file');
        return;
      } else if (e.key === 'Escape') {
        setShowFileSuggestions(false);
        return;
      }
    }

    if (showWorkflowSuggestions && workflowSuggestions.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
      } else if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        handleSelectSuggestion(workflowSuggestions[0].name, 'workflow');
        return;
      } else if (e.key === 'Escape') {
        setShowWorkflowSuggestions(false);
        return;
      }
    }

    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const value = e.target.value;
    const pos = e.target.selectionStart;
    setInput(value);
    setCursorPos(pos);

    // Check for @ mention (including open quoted @"path with spaces)
    const textBeforeCursor = value.substring(0, pos);
    const lastAt = textBeforeCursor.lastIndexOf('@');
    const lastHash = textBeforeCursor.lastIndexOf('#');
    const atPrefixValid = lastAt !== -1 && (lastAt === 0 || !/[A-Za-z0-9_]/.test(textBeforeCursor[lastAt - 1]));
    const afterAt = atPrefixValid ? textBeforeCursor.substring(lastAt + 1) : '';
    const isQuotedAt = afterAt.startsWith('"') || afterAt.startsWith("'");
    const isOpenQuotedAt = isQuotedAt && !afterAt.slice(1).includes(afterAt[0]) && !/[\r\n]/.test(afterAt);
    const isPlainAt = atPrefixValid && !isQuotedAt && !afterAt.includes(' ');

    // Prioritize the closest trigger (but keep open quoted @"..." active even if it contains #)
    if (atPrefixValid && (isOpenQuotedAt || (isPlainAt && (lastHash === -1 || lastAt > lastHash)))) {
      const query = (isQuotedAt ? afterAt.slice(1) : afterAt).toLowerCase();
      const filtered = projectFiles.filter(f => f.toLowerCase().includes(query)).slice(0, 5);
      setFileSuggestions(filtered);
      setShowFileSuggestions(filtered.length > 0);
      setShowWorkflowSuggestions(false);
    } else if (lastHash !== -1 && (lastAt === -1 || lastHash > lastAt) && !textBeforeCursor.substring(lastHash).includes(' ')) {
      const query = textBeforeCursor.substring(lastHash + 1).toLowerCase();
      const workflowsToSearch = workflows.length > 0 ? workflows : projectWorkflows;
      const filtered = workflowsToSearch.filter(w => w.name.toLowerCase().includes(query)).slice(0, 5);
      setWorkflowSuggestions(filtered);
      setShowWorkflowSuggestions(filtered.length > 0);
      setShowFileSuggestions(false);
    } else {
      setShowFileSuggestions(false);
      setShowWorkflowSuggestions(false);
    }
  };

  const handleSelectSuggestion = (value: string, type: 'file' | 'workflow') => {
    const trigger = type === 'file' ? '@' : '#';
    const triggerIdx = input.lastIndexOf(trigger, cursorPos - 1);
    if (triggerIdx === -1) return;
    const textBeforeTrigger = input.substring(0, triggerIdx);
    const textAfterCursor = input.substring(cursorPos);
    const inserted = type === 'file' ? formatFileMention(value) : `${trigger}${value}`;
    const newValue = textBeforeTrigger + inserted + ' ' + textAfterCursor;
    setInput(newValue);
    setShowFileSuggestions(false);
    setShowWorkflowSuggestions(false);

    // Set focus back and move cursor
    setTimeout(() => {
      const textarea = document.querySelector('textarea');
      if (textarea) {
        textarea.focus();
        const newPos = textBeforeTrigger.length + inserted.length + 1;
        textarea.setSelectionRange(newPos, newPos);
      }
    }, 0);
  };

  const handleFileCreate = async (fileName: string) => {
    setFileDialogOpen(false);
    try {
      if (!activeProject?.id) {
        toast({ title: "Error", description: "No active product", variant: "destructive" });
        return;
      }
      await appApi.writeMarkdownFile(activeProject.id, fileName, selectedText);
      toast({ title: "File created", description: `${fileName} created successfully.` });
    } catch (error) {
      console.error("Failed to create file", error);
      toast({ title: "Error", description: "Failed to create file.", variant: "destructive" });
    }
  };

  // Process message queue when loading finishes
  useEffect(() => {
    if (!isLoading && messageQueue.length > 0) {
      const nextMessage = messageQueue[0];
      setMessageQueue(prev => prev.slice(1));
      handleSend(nextMessage.text, undefined, undefined, undefined, {
        bypassSocratic: true,
        attachments: nextMessage.attachments ?? [],
        reuseMessageId: nextMessage.id,
      });
    }
  }, [isLoading, messageQueue]);

  const handleStop = async () => {
    telemetryApi.track('ui.button_clicked', { buttonId: 'stop_chat', location: 'chat_panel' });
    runIdRef.current++;
    activeSendRequestRef.current = null;
    isBackgroundRunRef.current = false;
    pendingIdleEventRef.current = null;
    isLoadingRef.current = false;
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    activeAssistantMessageIdRef.current = null;
    activeUserMessageIdRef.current = null;
    try {
      await appApi.stopAgentExecution(activeProject?.id);
      setIsLoading(false);
      toast({ title: 'Execution Stopped', description: 'The AI agent has been terminated.' });
    } catch (err: any) {
      console.error('Failed to stop agent:', err);
    }
  };

  const handleAcceptSocraticProposal = () => {
    if (!socraticState) return;
    trackEvent('socratic.grilling_started', {
      artifactType: socraticState.artifactType,
      trigger: 'suggestion_accepted',
    });
    setSocraticState(prev => prev ? { ...prev, mode: 'interrogation', step: 1 } : null);
  };

  const handleBypassSocraticProposal = () => {
    if (!socraticState) return;
    trackEvent('socratic.grilling_bypassed', {
      artifactType: socraticState.artifactType,
      reason: 'generate_immediately',
    });
    const promptToRun = socraticState.originalPrompt;
    setSocraticState(null);
    handleSend(promptToRun, undefined, undefined, undefined, { bypassSocratic: true });
  };

  const handleSocraticAnswer = (questionId: string, answer: string, mode: 'chip' | 'custom_text') => {
    if (!socraticState) return;
    const currentQ = socraticState.questions[socraticState.step - 1];
    const newTurn: SocraticTurn = {
      questionId,
      question: currentQ?.question || questionId,
      answer,
      mode,
      isDefault: answer.toLowerCase().includes('decide for me'),
    };

    trackEvent('socratic.turn_completed', {
      artifactType: socraticState.artifactType,
      step: socraticState.step,
      totalSteps: socraticState.totalSteps,
      answeredMode: mode,
    });

    if (activeProject?.id) {
      criticApi.sendFeedback({
        projectId: activeProject.id,
        feedbackType: 'socratic_decision',
        data: {
          artifactType: socraticState.artifactType,
          questionId,
          question: newTurn.question,
          answer,
          mode,
        }
      }).catch(console.error);
    }

    const updatedTurns = [...socraticState.answeredTurns, newTurn];

    if (socraticState.step < socraticState.totalSteps) {
      setSocraticState(prev => prev ? {
        ...prev,
        step: prev.step + 1,
        answeredTurns: updatedTurns,
      } : null);
    } else {
      trackEvent('socratic.grilling_completed', {
        artifactType: socraticState.artifactType,
        questionsAnswered: updatedTurns.length,
        durationMs: Date.now() - (socraticState.startTime || Date.now()),
      });

      let assumptionsBlock = '\n\n## Assumptions & Technical Defaults\n';
      updatedTurns.forEach(turn => {
        if (turn.isDefault) {
          assumptionsBlock += `- **${turn.question}**: Applied recommended default — *${turn.answer}* (Defaulted).\n`;
        } else {
          assumptionsBlock += `- **${turn.question}**: **${turn.answer}** (User Confirmed).\n`;
        }
      });

      const finalPrompt = `${socraticState.originalPrompt}\n${assumptionsBlock}`;
      setSocraticState(null);
      handleSend(finalPrompt, undefined, undefined, undefined, { bypassSocratic: true });
    }
  };

  const handleSocraticSkipTurn = () => {
    if (!socraticState) return;
    const currentQ = socraticState.questions[socraticState.step - 1];
    const defaultAns = currentQ?.defaultAssumption || 'Decide for me';
    handleSocraticAnswer(currentQ?.id || `q_${socraticState.step}`, defaultAns, 'chip');
  };

  const handleSocraticBypassImmediately = () => {
    if (!socraticState) return;
    trackEvent('socratic.grilling_bypassed', {
      artifactType: socraticState.artifactType,
      reason: 'skipped',
    });

    const remainingTurns: SocraticTurn[] = [];
    for (let i = socraticState.step - 1; i < socraticState.questions.length; i++) {
      const q = socraticState.questions[i];
      remainingTurns.push({
        questionId: q.id,
        question: q.question,
        answer: q.defaultAssumption || 'Decide for me',
        mode: 'default',
        isDefault: true,
      });
    }

    const allTurns = [...socraticState.answeredTurns, ...remainingTurns];
    let assumptionsBlock = '\n\n## Assumptions & Technical Defaults\n';
    allTurns.forEach(turn => {
      if (turn.isDefault) {
        assumptionsBlock += `- **${turn.question}**: Applied recommended default — *${turn.answer}* (Defaulted).\n`;
      } else {
        assumptionsBlock += `- **${turn.question}**: **${turn.answer}** (User Confirmed).\n`;
      }
    });

    const finalPrompt = `${socraticState.originalPrompt}\n${assumptionsBlock}`;
    setSocraticState(null);
    handleSend(finalPrompt, undefined, undefined, undefined, { bypassSocratic: true });
  };

  const handleSend = async (
    overrideInput?: string,
    skillId?: string,
    skillParams?: Record<string, string>,
    initialMessagesOverride?: any[],
    options?: {
      bypassSocratic?: boolean;
      attachments?: ChatImageAttachmentPayload[];
      reuseMessageId?: number;
    }
  ) => {
    const rawText = overrideInput !== undefined ? overrideInput : input;
    const isComposerSubmission =
      overrideInput === undefined &&
      options?.attachments === undefined &&
      !options?.reuseMessageId;
    const pendingPayloads =
      options?.attachments !== undefined
        ? options.attachments
        : isComposerSubmission
          ? toAttachmentPayloads(stagedAttachments)
          : [];

    if (!rawText.trim() && pendingPayloads.length === 0) return;

    if (isComposerSubmission && isProcessingAttachments) {
      toast({
        title: 'Processing Images',
        description: 'Please wait for image attachment processing to finish.',
      });
      return;
    }

    if (pendingPayloads.length > 0 && visionCapability.status === 'unsupported') {
      toast({
        title: 'Model Does Not Support Images',
        description: visionCapability.reason || 'Switch to a vision-capable model or remove attached images.',
        variant: 'destructive',
      });
      return;
    }

    const textToSend = rawText.trim() ? rawText : 'Please analyze the attached image(s).';
    const attachmentMeta: ChatAttachmentMeta[] = pendingPayloads.map((att) => ({
      name: att.name,
      mimeType: att.mimeType,
      sizeBytes: att.sizeBytes,
    }));

    // Socratic PM Intelligence Intent Interceptor (US-1) — skip when images are attached
    if (!options?.bypassSocratic && pendingPayloads.length === 0) {
      try {
        const detection = await socraticApi.detectIntent({
          prompt: textToSend,
          history: messages,
          projectId: activeProject?.id,
        });

        if (detection.isHighStakesArtifact && detection.questions && detection.questions.length > 0) {
          const userMessage = {
            id: Date.now(),
            role: 'user',
            content: textToSend,
            timestamp: new Date()
          };
          const baseMsgs = initialMessagesOverride ?? messages;
          setMessages([...baseMsgs, userMessage]);
          if (!overrideInput) {
            setInput('');
          }

          if (detection.triggerMode === 'slash_command') {
            trackEvent('socratic.grilling_started', {
              artifactType: detection.artifactType || 'prd',
              trigger: 'slash_command',
            });
            setSocraticState({
              active: true,
              mode: 'interrogation',
              artifactType: detection.artifactType || 'prd',
              topic: detection.topic,
              step: 1,
              totalSteps: detection.questions.length,
              questions: detection.questions,
              answeredTurns: [],
              originalPrompt: textToSend.replace(/^\/grill(?:-me)?\s*/i, ''),
              startTime: Date.now(),
            });
            return;
          } else {
            setSocraticState({
              active: true,
              mode: 'proposal',
              artifactType: detection.artifactType || 'prd',
              topic: detection.topic,
              step: 1,
              totalSteps: detection.questions.length,
              questions: detection.questions,
              answeredTurns: [],
              originalPrompt: textToSend,
              startTime: Date.now(),
            });
            return;
          }
        }
      } catch (err) {
        console.warn('[ChatPanel] Socratic intent detection fallback:', err);
      }
    }

    // Intercept manual "approve" message to accept the last proposed revision
    const lowerText = textToSend.trim().toLowerCase();

    if (lowerText === 'approve' || lowerText === 'approved' || lowerText === 'accept' || lowerText === 'accept changes') {
      const lastRevisionMessage = [...messages].reverse().find(m =>
        m.role === 'assistant' &&
        (/<propose[d]?_revision/i.test(m.content))
      );

      if (lastRevisionMessage) {
        const match = lastRevisionMessage.content.match(/<PROPOSE[D]?_REVISION\s*>([\s\S]*?)(?:<\/PROPOSE[D]?_REVISION>|$)/i);
        if (match) {
          try {
            const rawJson = match[1].trim();
            const revision: any = extractAndParseJson(rawJson);

            // Normalize comment IDs
            const rawCommentIds = revision.commentIds || revision.commentId;
            const normalizedCommentIds = Array.isArray(rawCommentIds)
              ? rawCommentIds
              : (rawCommentIds ? [rawCommentIds] : []);

            let resolvedFileName = revision.fileName || revision.filename || revision.file || revision.filePath || revision.path || '';
            if (!resolvedFileName) {
              for (let i = messages.length - 1; i >= 0; i--) {
                const fileMatch = messages[i].content?.match(/(?:on|in) file ["']([^"']+)["']/i);
                if (fileMatch) {
                  resolvedFileName = fileMatch[1];
                  break;
                }
              }
            }

            const resolvedProjectId = activeProject?.id || '';
            if (revision.projectId && resolvedProjectId && revision.projectId !== resolvedProjectId) {
              throw new Error('Revision targets a different project than the active workspace');
            }

            const updatedRevision = {
              ...revision,
              projectId: resolvedProjectId,
              fileName: resolvedFileName,
              original: typeof revision.original === 'string' ? revision.original : (revision.original != null ? String(revision.original) : ''),
              replacement: typeof revision.replacement === 'string' ? revision.replacement : (revision.replacement != null ? String(revision.replacement) : ''),
              commentIds: normalizedCommentIds
            };

            if (!updatedRevision.fileName || !updatedRevision.projectId) {
              throw new Error('Revision missing fileName or projectId');
            }

            let newContent = '';
            if (updatedRevision.original) {
              const currentContent = await filesApi.readFile(updatedRevision.projectId, updatedRevision.fileName);
              if (!currentContent.includes(updatedRevision.original)) {
                throw new Error('Original text segment was not found in the file');
              }
              newContent = currentContent.replace(updatedRevision.original, () => updatedRevision.replacement);
            } else {
              newContent = updatedRevision.replacement;
            }

            await filesApi.writeFile(updatedRevision.projectId, updatedRevision.fileName, newContent);

            // Resolve the comments
            const currentComments = await filesApi.getComments(updatedRevision.projectId, updatedRevision.fileName);
            let targetCommentIds = [...updatedRevision.commentIds];
            if (targetCommentIds.length === 0) {
              if (updatedRevision.original) {
                const matching = currentComments.filter(c =>
                  c.status === 'open' &&
                  (c.anchorText === updatedRevision.original || updatedRevision.original.includes(c.anchorText))
                );
                targetCommentIds = matching.map(c => c.id);
              } else {
                targetCommentIds = currentComments.filter(c => c.status === 'open').map(c => c.id);
              }
            }

            if (targetCommentIds.length > 0) {
              const updatedComments = currentComments.map(c => {
                if (targetCommentIds.includes(c.id)) {
                  return {
                    ...c,
                    status: 'resolved' as const,
                    resolvedAt: new Date().toISOString(),
                    resolvedBy: 'ai' as const
                  };
                }
                return c;
              });
              await filesApi.saveComments(updatedRevision.projectId, updatedRevision.fileName, updatedComments);
            }

            toast({ title: "Revision Approved & Applied", description: "Comments successfully marked as resolved." });

            // Dispatch workspace reload
            window.dispatchEvent(new CustomEvent('productos:file-changed', {
              detail: { fileName: updatedRevision.fileName }
            }));

            if (!overrideInput) {
              setInput('');
            }

            setMessages(prev => [
              ...prev,
              { id: Date.now(), role: 'user', content: textToSend, timestamp: new Date() },
              {
                id: Date.now() + 1,
                role: 'assistant',
                content: `✅ **Approval Confirmed**\n\nThe proposed revision for **${updatedRevision.fileName}** has been approved and applied. All ${targetCommentIds.length} comments have been marked as resolved.`,
                timestamp: new Date(),
                status: 'success'
              }
            ]);
            return;
          } catch (e: any) {
            console.error('Failed to auto-approve revision:', e);
          }
        }
      }
    }

    telemetryApi.track('chat.message_sent');
    if (pendingPayloads.length > 0 && isComposerSubmission) {
      const sourceSet = new Set(stagedAttachments.map((a) => a.source));
      const attachSource = sourceSet.size === 1 ? Array.from(sourceSet)[0] : 'mixed';
      telemetryApi.track('chat.image_attached', {
        count: pendingPayloads.length,
        source: attachSource,
      });
    }
    setUserPromptCount(prev => prev + 1);

    if (isLoading && overrideInput === undefined && !options?.reuseMessageId) {
      // Add to queue and show in UI as pending
      const queuedMsgId = Date.now();
      const userMessage = {
        id: queuedMsgId,
        role: 'user',
        content: textToSend,
        timestamp: new Date(),
        status: 'sending' as const,
        ...(pendingPayloads.length > 0 ? { attachments: pendingPayloads, attachmentMeta } : {}),
      };
      setMessages(prev => [...prev, userMessage]);
      setMessageQueue(prev => [
        ...prev,
        {
          id: queuedMsgId,
          text: textToSend,
          ...(pendingPayloads.length > 0 ? { attachments: pendingPayloads } : {}),
        },
      ]);
      setInput('');
      if (isComposerSubmission && pendingPayloads.length > 0) {
        for (const att of pendingPayloads) {
          if (att.id) {
            removeAttachment(att.id);
          }
        }
      }
      toast({ title: 'Message Queued', description: 'Your message will be sent once the AI finishes responding.' });
      return;
    }

    const runId = ++runIdRef.current;
    let assistantMessageId: number | undefined;
    let currentAbortController: AbortController | null = null;

    const userMessageId = options?.reuseMessageId ?? Date.now();
    const userMessage = {
      id: userMessageId,
      role: 'user',
      content: textToSend,
      timestamp: new Date(),
      status: 'sending' as const,
      ...(pendingPayloads.length > 0 ? { attachments: pendingPayloads, attachmentMeta } : {}),
    };

    const baseMsgs = (initialMessagesOverride ?? messages).filter((m) => m.id !== userMessageId);
    if (options?.reuseMessageId) {
      setMessages(prev => prev.map((m) => (m.id === userMessageId ? userMessage : m)));
    } else {
      setMessages([...baseMsgs, userMessage]);
    }
    if (overrideInput === undefined) {
      setInput('');
    }
    if (isComposerSubmission && pendingPayloads.length > 0) {
      for (const att of pendingPayloads) {
        if (att.id) {
          removeAttachment(att.id);
        }
      }
    }

    // Reset auto-scroll when user sends a message
    autoScrollRef.current = true;
    setIsLoading(true);

    const lowerInput = textToSend.toLowerCase().trim();

    // ─── Chat-driven configuration commands ───
    if (lowerInput === '/usage' || lowerInput === '/stats') {
      try {
        const stats = await appApi.getUsageStatistics();
        const costStr = stats.totalCostUsd.toFixed(2);
        const hoursSaved = (stats.totalTimeSavedMinutes / 60).toFixed(1);
        const cacheEff = stats.totalInputTokens ? Math.round((stats.totalCacheReadTokens / stats.totalInputTokens) * 100) : 0;

        const summary = `### 📊 Real-time Usage Analytics
- **Total Cost:** $${costStr} USD
- **Tokens:** ${stats.totalInputTokens.toLocaleString()} in / ${stats.totalOutputTokens.toLocaleString()} out
- **Cache Efficiency:** ${cacheEff}% (${stats.totalCacheReadTokens.toLocaleString()} tokens)
- **Tool Calls:** ${stats.totalToolCalls} executed
- **Estimated Time Saved:** ${hoursSaved} hours

*View full details in [Settings -> Billing & Usage](/settings/usage)*`;

        setMessages(prev => [...prev, {
          id: Date.now() + 1,
          role: 'assistant',
          content: summary,
          timestamp: new Date()
        }]);
      } catch (err) {
        toast({ title: 'Failed to fetch stats', variant: 'destructive' });
      } finally {
        setIsLoading(false);
      }
      return;
    }

    try {

      // ─── Chat-driven configuration commands ───

      // Schedule a workflow (examples: "schedule #my-workflow daily", "schedule #x every day at 8:30", "schedule #x cron 0 9 * * * in Asia/Jerusalem")
      if (lowerInput.startsWith('schedule ') || lowerInput.startsWith('set schedule ')) {
        if (!activeProject?.id) {
          setMessages(prev => [...prev, { id: Date.now() + 1, role: 'assistant', content: 'Please select a product first, then I can schedule one of its workflows.', timestamp: new Date() }]);
          return;
        }

        const workflowMention = input.match(/#([^\s]+)/);
        const workflowName = workflowMention?.[1]?.trim();
        const target = workflowName
          ? projectWorkflows.find(w => w.name.toLowerCase() === workflowName.toLowerCase() || w.id.toLowerCase() === workflowName.toLowerCase())
          : projectWorkflows[0];

        if (!target) {
          setMessages(prev => [...prev, { id: Date.now() + 1, role: 'assistant', content: 'I couldn\'t find that workflow. Try: `schedule #workflow-name daily`.', timestamp: new Date() }]);
          return;
        }

        const localTz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
        const tzMatch = input.match(/\bin\s+([A-Za-z_\/+-]+)\b/i);
        const timezone = tzMatch?.[1] || localTz;

        // Time parser: supports "at 8", "at 8:30", "at 8pm", "at 08:30 am"
        const tm = input.match(/\bat\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/i);
        let hour = 9;
        let minute = 0;
        if (tm) {
          hour = parseInt(tm[1], 10);
          minute = tm[2] ? parseInt(tm[2], 10) : 0;
          const ap = tm[3]?.toLowerCase();
          if (ap === 'pm' && hour < 12) hour += 12;
          if (ap === 'am' && hour === 12) hour = 0;
        }

        const weekdays: Record<string, number> = {
          sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6
        };

        let cron = `${minute} ${hour} * * *`;

        if (lowerInput.includes('hourly') || lowerInput.includes('every hour')) {
          cron = `${minute} * * * *`;
        } else if (lowerInput.includes('weekdays') || lowerInput.includes('weekday')) {
          cron = `${minute} ${hour} * * 1-5`;
        } else if (lowerInput.includes('weekly') || lowerInput.includes('every week')) {
          cron = `${minute} ${hour} * * 1`;
          for (const [day, idx] of Object.entries(weekdays)) {
            if (lowerInput.includes(day)) {
              cron = `${minute} ${hour} * * ${idx}`;
              break;
            }
          }
        } else if (lowerInput.includes('daily') || lowerInput.includes('every day')) {
          cron = `${minute} ${hour} * * *`;
        }

        const cronMatch = input.match(/cron\s+(.+)$/i);
        if (cronMatch?.[1]) cron = cronMatch[1].trim();

        await appApi.setWorkflowSchedule(activeProject.id, target.id, {
          enabled: true,
          cron,
          timezone,
        });

        const updatedWorkflows = await appApi.getProjectWorkflows(activeProject.id);
        setProjectWorkflows(updatedWorkflows);

        setMessages(prev => [...prev, {
          id: Date.now() + 1,
          role: 'assistant',
          content: `Scheduled **${target.name}** with cron \`${cron}\` in timezone **${timezone}**.`,
          timestamp: new Date()
        }]);

        setIsLoading(false);
        return;
      }

      // Pause/clear a workflow schedule
      if (lowerInput.startsWith('pause schedule') || lowerInput.startsWith('clear schedule') || lowerInput.startsWith('unschedule ')) {
        if (!activeProject?.id) {
          setMessages(prev => [...prev, { id: Date.now() + 1, role: 'assistant', content: 'Please select a product first, then I can clear a workflow schedule.', timestamp: new Date() }]);
          setIsLoading(false);
          return;
        }

        const workflowMention = input.match(/#([^\s]+)/);
        const workflowName = workflowMention?.[1]?.trim();
        const target = workflowName
          ? projectWorkflows.find(w => w.name.toLowerCase() === workflowName.toLowerCase() || w.id.toLowerCase() === workflowName.toLowerCase())
          : projectWorkflows[0];

        if (!target) {
          setMessages(prev => [...prev, { id: Date.now() + 1, role: 'assistant', content: 'I couldn\'t find that workflow to unschedule.', timestamp: new Date() }]);
          setIsLoading(false);
          return;
        }

        await appApi.clearWorkflowSchedule(activeProject.id, target.id);
        const updatedWorkflows = await appApi.getProjectWorkflows(activeProject.id);
        setProjectWorkflows(updatedWorkflows);

        setMessages(prev => [...prev, {
          id: Date.now() + 1,
          role: 'assistant',
          content: `Schedule cleared for **${target.name}**.`,
          timestamp: new Date()
        }]);

        setIsLoading(false);
        return;
      }

      // Create a workflow
      if (lowerInput.startsWith('create a workflow') || lowerInput.startsWith('generate a workflow')) {
        const prompt = input.replace(/^(create|generate) a workflow (to|for)?/i, '').trim();
        // FIX(F6): Show user-friendly message when no project is selected instead of failing silently
        if (!activeProject?.id) {
          setMessages(prev => [...prev, { id: Date.now() + 1, role: 'assistant', content: 'To create a workflow, please **create or select a product** first from the sidebar.', timestamp: new Date() }]);
          return;
        }
        if (prompt) {
          toast({ title: 'Analyzing Request', description: 'Designing your workflow...' });
          const result = await generateWorkflow(prompt, '', skills);
          if (result) {
            const aiMessage = {
              id: Date.now() + 1,
              role: 'assistant',
              content: `I've designed a workflow: **${result.name}** (${result.steps.length} steps).\n\nPlease review and approve:\n\n<PROPOSE_CONFIG>${JSON.stringify({
                type: 'create_workflow',
                payload: { name: result.name, description: `Generated from: ${prompt}`, steps: result.steps }
              })}</PROPOSE_CONFIG>`,
              timestamp: new Date()
            };
            setMessages(prev => [...prev, aiMessage]);
            return;
          }
        }
      }

      // Create a skill
      if (lowerInput.startsWith('create a skill') || lowerInput.startsWith('generate a skill')) {
        const prompt = input.replace(/^(create|generate) a skill (to|for)?/i, '').trim();
        if (prompt) {
          const aiMessage = {
            id: Date.now() + 1,
            role: 'assistant',
            content: `I'll create a skill based on your request. Please approve:\n\n<PROPOSE_CONFIG>${JSON.stringify({
              type: 'create_skill',
              payload: { name: prompt.split(' ').slice(0, 4).join(' '), description: prompt, template: `You are a specialized assistant for: ${prompt}. Help the user with this specific task.`, category: 'custom' }
            })}</PROPOSE_CONFIG>`,
            timestamp: new Date()
          };
          setMessages(prev => [...prev, aiMessage]);
          return;
        }
      }

      // Install MCP server
      if (lowerInput.startsWith('install mcp') || lowerInput.startsWith('add mcp')) {
        const query = input.replace(/^(install|add) mcp (server)?/i, '').trim();
        if (query) {
          toast({ title: 'Searching Marketplace', description: `Looking for "${query}"...` });
          try {
            const servers = await appApi.fetchMcpMarketplace(query);
            if (servers.length > 0) {
              const server = servers[0];
              const aiMessage = {
                id: Date.now() + 1,
                role: 'assistant',
                content: `I found **${server.name}** in the MCP marketplace.\n\n${server.description || ''}\n\nWould you like to install it?\n\n<PROPOSE_CONFIG>${JSON.stringify({
                  type: 'install_mcp',
                  payload: { id: server.id, name: server.name, description: server.description, command: server.command, args: server.args }
                })}</PROPOSE_CONFIG>`,
                timestamp: new Date()
              };
              setMessages(prev => [...prev, aiMessage]);
            } else {
              setMessages(prev => [...prev, { id: Date.now() + 1, role: 'assistant', content: `No MCP servers found matching "${query}". Try a different search term or browse the MCP Marketplace in Settings.`, timestamp: new Date() }]);
            }
            return;
            // FIX(F5): Show user-friendly error message and stop loading when MCP search fails
          } catch (err: any) {
            console.error('MCP search failed:', err);
            setMessages(prev => [...prev, { id: Date.now() + 1, role: 'assistant', content: `Failed to search the MCP marketplace: ${err.message || 'Unknown error'}. You can browse it manually in Settings.`, timestamp: new Date() }]);
            return;
          }
        }
      }

      // Configure LLM
      // FIX(F1): Improved regex to handle chip pre-fill variant ("Configure LLM provider ...")
      // FIX(F2): Fall back to providerLabels keys when availableProviders is empty (e.g. backend unavailable)
      // FIX(F3): Guard against empty requestedProvider to prevent false positive match
      if (lowerInput.startsWith('configure llm') || lowerInput.startsWith('switch llm') || lowerInput.startsWith('change llm') || lowerInput.startsWith('set llm') || lowerInput.startsWith('configure provider')) {
        const knownProviderKeys = Object.keys(providerLabels) as ProviderType[];
        const providers = availableProviders.length > 0 ? availableProviders : knownProviderKeys;
        const providersList = providers.map(p => `- **${providerLabels[p] || p}** (\`${p}\`)`).join('\n');

        // Extract the requested provider name — handle all variants:
        //   "configure llm claude", "configure llm to claude", "configure llm provider claude",
        //   "Configure LLM provider to claude", "switch llm ollama"
        const requestedProvider = input.replace(/^(configure|switch|change|set)\s+(llm|provider)\s*(provider)?\s*(to)?\s*/i, '').trim().toLowerCase();

        const matched = providers.find(p =>
          providerLabels[p]?.toLowerCase().includes(requestedProvider) ||
          p.toLowerCase().includes(requestedProvider)
        );

        if (matched && requestedProvider) {
          const aiMessage = {
            id: Date.now() + 1,
            role: 'assistant',
            content: `I'll switch your LLM provider. Please approve:\n\n<PROPOSE_CONFIG>${JSON.stringify({
              type: 'configure_llm',
              payload: { provider: matched, label: providerLabels[matched] || matched }
            })}</PROPOSE_CONFIG>`,
            timestamp: new Date()
          };
          setMessages(prev => [...prev, aiMessage]);
          return;
        } else {
          setMessages(prev => [...prev, { id: Date.now() + 1, role: 'assistant', content: `Available LLM providers:\n${providersList}\n\nType e.g. \`configure llm ollama\` to switch.`, timestamp: new Date() }]);
          return;
        }
      }

      // Handle @ file references and # workflow references
      let enrichedInput = textToSend;
      const contextParts = [];

      if (activeProject?.id) {
        const matchedFiles = extractReferencedFiles(textToSend, projectFiles);
        for (const matchedFile of matchedFiles) {
          try {
            const content = await appApi.readMarkdownFile(activeProject.id, matchedFile);
            contextParts.push(`\n--- FILE: ${matchedFile} ---\n${content}\n--- END FILE ---\n`);
          } catch (err) {
            console.warn(`Failed to read referenced file: ${matchedFile}`, err);
          }
        }
      }

      if (activeProject?.id) {
        // Fix workflow mention detection to handle names with spaces
        for (const wf of projectWorkflows) {
          const mentionStr = `#${wf.name}`;
          if (textToSend.includes(mentionStr)) {
            contextParts.push(`\n--- WORKFLOW: ${wf.name} (ID: ${wf.id}) ---\n${JSON.stringify(wf, null, 2)}\n--- END WORKFLOW ---\n`);
          }
        }
      }

      if (contextParts.length > 0) {
        enrichedInput = `User is referencing these items:\n${contextParts.join('\n')}\n\nUser Question: ${textToSend}`;
      }

      const chatMessages: ChatMessage[] = baseMsgs
        .filter(m => m.status !== 'sending')
        .map(m => ({ role: m.role, content: m.content }));
      chatMessages.push({
        role: 'user',
        content: enrichedInput,
        ...(pendingPayloads.length > 0 ? { attachments: pendingPayloads } : {}),
      });

      // Add a placeholder message for the assistant that will be populated by the stream
      const targetAssistantMsgId: number = Date.now() + 1;
      assistantMessageId = targetAssistantMsgId;
      activeAssistantMessageIdRef.current = targetAssistantMsgId;
      activeUserMessageIdRef.current = userMessageId;
      setMessages(prev => [...prev, {
        id: targetAssistantMsgId,
        role: 'assistant',
        content: '',
        timestamp: new Date()
      }]);

      const abortController = new AbortController();
      currentAbortController = abortController;
      abortControllerRef.current = abortController;
      activeSendRequestRef.current = runId;
      isBackgroundRunRef.current = false;
      pendingIdleEventRef.current = null;
      isLoadingRef.current = true;

      const response = await appApi.sendMessage(
        chatMessages,
        activeProject?.id,
        skillId || activeSkillId,
        skillParams || activeSkillParams,
        activeProvider,
        abortController.signal
      );

      pendingIdleEventRef.current = null;
      if (runIdRef.current !== runId) {
        return;
      }

      // Intercept <SAVE_WORKFLOW> tags produced by the AI system prompt.
      // Directly resolve skill names to IDs and show a PROPOSE_CONFIG approval
      // card — no second AI call needed (the AI already designed the workflow).
      //
      // IMPORTANT: The response.content is ALSO already streamed into the placeholder
      // message via chat-delta events. We only overwrite the message content if we
      // actually transform it (e.g. SAVE_WORKFLOW → PROPOSE_CONFIG). Otherwise we
      // leave the streamed content in place to avoid duplicating the response.
      let finalContent = response.content;
      let contentWasTransformed = false;
      const saveWorkflowMatch = finalContent.match(/<SAVE_WORKFLOW>([\s\S]*?)<\/SAVE_WORKFLOW>/);
      if (saveWorkflowMatch && activeProject?.id) {
        // Strip SUGGEST_WORKFLOW tags referencing the not-yet-saved workflow.
        finalContent = finalContent.replace(/<SUGGEST_WORKFLOW>[\s\S]*?<\/SUGGEST_WORKFLOW>/g, '');
        contentWasTransformed = true;

        try {
          const workflowData = extractAndParseJson(saveWorkflowMatch[1]);
          const planSteps: any[] = Array.isArray(workflowData.steps) ? workflowData.steps : [];

          // Fetch installed skills to resolve name → UUID
          const allSkills = await appApi.getAllSkills();
          const normalise = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

          // Pre-generate stable step IDs so depends_on can be resolved
          const idMap: Record<string, string> = {};
          planSteps.forEach((s: any, i: number) => {
            idMap[s.id || `step${i + 1}`] = `step_${Date.now()}_${i}`;
          });

          const resolvedSteps: WorkflowStep[] = planSteps.map((planStep: any, i: number) => {
            const skillRef: string = planStep.config?.skill_id || planStep.skill_name_ref || '';
            const matchedSkill =
              allSkills.find(s => s.name === skillRef) ||
              allSkills.find(s => normalise(s.name) === normalise(skillRef)) ||
              allSkills.find(s => normalise(s.name).includes(normalise(skillRef))) ||
              allSkills.find(s => normalise(skillRef).includes(normalise(s.name))) ||
              allSkills[0];

            if (!matchedSkill) throw new Error(`No skills available for step "${planStep.name}"`);

            const stepId = idMap[planStep.id || `step${i + 1}`];
            const cfg = planStep.config || {};

            // Resolve depends_on: prefer cfg.depends_on, then planStep.depends_on, then sequential fallback
            let dependsOn: string[] = [];
            const rawDeps: any[] = Array.isArray(cfg.depends_on)
              ? cfg.depends_on
              : Array.isArray(planStep.depends_on)
                ? planStep.depends_on
                : [];
            if (rawDeps.length > 0) {
              dependsOn = rawDeps.map((d: string) => idMap[d]).filter(Boolean);
            } else if (i > 0) {
              dependsOn = [idMap[planSteps[i - 1].id || `step${i}`]].filter(Boolean);
            }

            // Strip {{output_directory}}/ prefix from output paths
            const outputFile = (cfg.output_file || `${(planStep.name || 'step').toLowerCase().replace(/[^a-z0-9]/g, '_')}_output.md`)
              .replace(/^\{\{output_directory\}\}\//g, '');

            const rawType: string = planStep.step_type || 'agent';
            const normalizedType = rawType === 'SubAgent' ? 'subagent'
              : rawType === 'api_call' ? 'apicall'
                : rawType.toLowerCase();

            return {
              id: stepId,
              name: planStep.name || 'Unnamed Step',
              step_type: normalizedType as any,
              config: {
                skill_id: normalizedType === 'input' ? '' : matchedSkill.id,
                parameters: cfg.parameters || {},
                input_files: cfg.input_files || null,
                output_file: outputFile,
                artifact_type: cfg.artifact_type,
                artifact_title: cfg.artifact_title,
                parallel: cfg.parallel === true || normalizedType === 'subagent',
                items_source: cfg.items_source || (i > 0 ? `{{steps.${idMap[planSteps[i - 1].id || `step${i}`]}.output}}` : undefined),
                output_pattern: cfg.output_pattern || (normalizedType === 'subagent' ? 'results/{item}.md' : undefined),
                context: cfg.context || (normalizedType === 'subagent' ? 'fork' : undefined),
                source_type: normalizedType === 'input' ? (cfg.source_type || 'ProjectFile') : cfg.source_type,
                source_value: normalizedType === 'input' ? (cfg.source_value || '') : cfg.source_value,
              },
              depends_on: dependsOn,
            };
          });

          const proposeConfig: ConfigAction = {
            type: 'create_workflow',
            payload: {
              name: workflowData.name || 'Generated Workflow',
              description: workflowData.description || `Generated from: ${textToSend}`,
              steps: resolvedSteps,
            },
          };

          finalContent = finalContent.replace(
            /<SAVE_WORKFLOW>[\s\S]*?<\/SAVE_WORKFLOW>/,
            `<PROPOSE_CONFIG>${JSON.stringify(proposeConfig)}</PROPOSE_CONFIG>`
          );
        } catch (e) {
          console.error('[ChatPanel] Failed to process SAVE_WORKFLOW:', e);
          finalContent = finalContent.replace(
            /<SAVE_WORKFLOW>[\s\S]*?<\/SAVE_WORKFLOW>/,
            `\n\n_Could not prepare workflow for approval: ${e instanceof Error ? e.message : 'Unknown error'}_`
          );
        }
      }

      // Determine if the response content was transformed. If not, use whatever was
      // already streamed into the placeholder via chat-delta events (avoids duplication).
      // The response.content is the canonical full text from the backend and is used
      // to detect empty responses or apply SAVE_WORKFLOW transformations.
      const streamedIsEmpty = !finalContent.trim();
      const targetAssistantId = assistantMessageId ?? (Date.now() + 1);

      setMessages(prev => {
        const idx = prev.findIndex(m => m.id === targetAssistantId);
        const existingMsg = idx !== -1 ? prev[idx] : null;
        const streamedContent = existingMsg?.content ?? '';

        // Check if the AI truly returned nothing (both stream and full response are empty)
        const aiReturnedEmpty = streamedIsEmpty && !streamedContent.trim();

        let resolvedContent: string;
        if (aiReturnedEmpty) {
          // Nothing at all — show fallback error
          resolvedContent = '_The AI agent returned an empty response. The provider may be misconfigured or unavailable. Check the Trace Logs for details._';
        } else if (contentWasTransformed) {
          // SAVE_WORKFLOW was processed — use the transformed content
          resolvedContent = finalContent;
        } else {
          // Always use the canonical finalContent from the backend to ensure we have the complete tags and no truncation.
          resolvedContent = finalContent.trim() ? finalContent : streamedContent;
        }

        const updatedStatus: 'error' | 'success' = aiReturnedEmpty ? 'error' : 'success';

        if (idx !== -1) {
          return prev.map(m => m.id === targetAssistantId
            ? { ...m, content: resolvedContent, status: updatedStatus }
            : m.id === userMessage.id
              ? {
                ...m,
                status: updatedStatus,
                ...(updatedStatus === 'success' && m.attachments ? { attachments: undefined } : {}),
              }
              : m
          );
        }
        // Fallback: if placeholder was lost (race condition), update trailing identical assistant bubble if present, else append
        const updatedPrev = prev.map(m =>
          m.id === userMessage.id
            ? {
              ...m,
              status: updatedStatus,
              ...(updatedStatus === 'success' && m.attachments ? { attachments: undefined } : {}),
            }
            : m
        );
        const lastMsg = updatedPrev[updatedPrev.length - 1];
        if (lastMsg && lastMsg.role === 'assistant' && (lastMsg.content || '').trim() === resolvedContent.trim()) {
          return updatedPrev.map((m, i) =>
            i === updatedPrev.length - 1
              ? { ...m, content: resolvedContent, status: updatedStatus }
              : m
          );
        }
        return [
          ...updatedPrev,
          { id: targetAssistantId, role: 'assistant', content: resolvedContent, timestamp: new Date(), status: updatedStatus }
        ];
      });
    } catch (error: any) {
      if (runIdRef.current !== runId || currentAbortController?.signal.aborted) {
        return;
      }

      // Check if backend agent is actually still running!
      let agentStillRunning = false;
      try {
        const agentStatus = await appApi.getAgentStatus(activeProject?.id);
        if (agentStatus?.isRunning) {
          agentStillRunning = true;
        }
      } catch (e) {
        // ignore status check failure
      }

      if (agentStillRunning) {
        console.log('[ChatPanel] HTTP connection dropped or timed out, but agent is still actively executing on backend');
        if (activeSendRequestRef.current === runId) {
          activeSendRequestRef.current = null;
        }
        isBackgroundRunRef.current = true;
        setIsAgentRunning(true);
        toast({
          title: 'Agent Running in Background',
          description: 'The agent is actively executing sub-agents and tools on the server. You can monitor progress or stop it anytime.',
        });
        return;
      }

      const pendingIdle = pendingIdleEventRef.current?.runId === runId ? pendingIdleEventRef.current : null;
      const hasCompletionEvidence = Boolean(pendingIdle?.payload?.result || pendingIdle?.payload?.chatFileName);
      if (pendingIdle && hasCompletionEvidence) {
        pendingIdleEventRef.current = null;
        if (activeSendRequestRef.current === runId) {
          activeSendRequestRef.current = null;
        }
        isBackgroundRunRef.current = false;
        setIsAgentRunning(false);
        await reconcileBackgroundCompletionRef.current(pendingIdle.payload, runId, userMessageId);
        return;
      }

      console.error('Failed to send message:', error);
      // Mark as error and clean up empty assistant placeholder so no blank bubble remains
      setMessages(prev => prev
        .filter(m => m.id !== assistantMessageId || m.content.trim().length > 0)
        .map(m => m.id === (userMessage ? userMessage.id : -1) ? { ...m, status: 'error' } : m)
      );

      toast({
        title: 'Error',
        description: error.message || 'Failed to send message to AI',
        variant: 'destructive'
      });
    } finally {
      if (activeSendRequestRef.current === runId) {
        activeSendRequestRef.current = null;
      }
      if (abortControllerRef.current === currentAbortController) {
        abortControllerRef.current = null;
      }
      // Check if backend agent is still running before resetting loading state
      let stillRunningOnBackend = false;
      try {
        const check = await appApi.getAgentStatus(activeProject?.id);
        if (check?.isRunning) {
          stillRunningOnBackend = true;
        }
      } catch (e) { }

      if (runIdRef.current === runId && !stillRunningOnBackend) {
        const needsBackgroundReconcile = isBackgroundRunRef.current;
        const pendingIdle = pendingIdleEventRef.current?.runId === runId ? pendingIdleEventRef.current : null;
        pendingIdleEventRef.current = null;
        isLoadingRef.current = false;
        isBackgroundRunRef.current = false;
        setIsLoading(false);
        setIsAgentRunning(false);
        // Increment agent response count if we finished loading (successful or not, 
        // but usually we want to count successful ones. For simplicity, we count any attempt that finishes)
        setAgentResponseCount(prev => prev + 1);
        if (needsBackgroundReconcile) {
          await reconcileBackgroundCompletionRef.current(pendingIdle?.payload ?? null, runId, userMessageId);
        }
        if (assistantMessageId && activeAssistantMessageIdRef.current === assistantMessageId) {
          activeAssistantMessageIdRef.current = null;
        }
        if (activeUserMessageIdRef.current === userMessageId) {
          activeUserMessageIdRef.current = null;
        }
      }
    }
  };

  const reconcileBackgroundCompletion = useCallback(async (
    payload: any | null,
    expectedRunId: number,
    fallbackUserMessageId?: number
  ) => {
    const projId = activeProjectRef.current?.id;
    const targetAssistantId = activeAssistantMessageIdRef.current;
    const targetUserMessageId = fallbackUserMessageId ?? activeUserMessageIdRef.current;
    let restoredFromHistory = false;

    if (projId) {
      try {
        let targetChatFile = payload?.chatFileName;
        if (!targetChatFile) {
          const files = await appApi.getChatFiles(projId);
          if (runIdRef.current !== expectedRunId || activeSendRequestRef.current !== null || activeProjectRef.current?.id !== projId) {
            return;
          }
          if (Array.isArray(files) && files.length > 0) {
            targetChatFile = files[0];
          }
        }
        if (targetChatFile) {
          const history = await appApi.loadChatHistory(projId, targetChatFile);
          if (runIdRef.current !== expectedRunId || activeSendRequestRef.current !== null || activeProjectRef.current?.id !== projId) {
            return;
          }
          if (Array.isArray(history) && history.length > 0) {
            const restored = history.map((m: any, idx: number) => ({
              id: Date.now() + idx,
              role: m.role,
              content: m.content,
              timestamp: new Date(),
              status: 'success' as const
            }));
            setMessages(prev => {
              const queuedIds = new Set(messageQueueRef.current.map(q => q.id));
              return [...restored, ...prev.filter(m => queuedIds.has(m.id))];
            });
            restoredFromHistory = true;
          }
        }
      } catch (err) {
        console.error('[ChatPanel] Failed to reload chat after background agent completion:', err);
      }
    }

    if (
      runIdRef.current !== expectedRunId ||
      activeSendRequestRef.current !== null ||
      activeProjectRef.current?.id !== projId
    ) {
      return;
    }

    if (!restoredFromHistory) {
      const queuedIds = new Set(messageQueueRef.current.map(q => q.id));
      const resolvedAssistantContent = payload?.result?.content;
      setMessages(prev => prev.map(m => {
        if (targetAssistantId && m.id === targetAssistantId && resolvedAssistantContent) {
          return { ...m, content: resolvedAssistantContent, status: 'success' as const };
        }
        if (
          m.role === 'user' &&
          m.status === 'sending' &&
          targetUserMessageId !== null &&
          m.id === targetUserMessageId &&
          !queuedIds.has(m.id)
        ) {
          return { ...m, status: 'success' as const };
        }
        return m;
      }));
    }

    if (runIdRef.current === expectedRunId) {
      if (targetUserMessageId !== null && activeUserMessageIdRef.current === targetUserMessageId) {
        activeUserMessageIdRef.current = null;
      }
      if (targetAssistantId !== null && activeAssistantMessageIdRef.current === targetAssistantId) {
        activeAssistantMessageIdRef.current = null;
      }
    }

    if (payload && !payload.stopped) {
      toast({
        title: 'Agent Completed',
        description: 'Agent finished task.',
      });
    }
  }, [toast]);

  reconcileBackgroundCompletionRef.current = reconcileBackgroundCompletion;

  const handleRetry = (messageId: number, editedText?: string) => {
    const msg = messages.find(m => m.id === messageId);
    if (msg && msg.role === 'user') {
      const replayText = (editedText ?? msg.content ?? '').trim();
      const msgAttachments = msg.attachments;
      if (!replayText && (!msgAttachments || msgAttachments.length === 0)) return;

      // Remove assistant's empty placeholder if it exists (usually from the failed attempt)
      setMessages(prev => prev.filter(m => m.id !== messageId + 1));
      handleSend(replayText, undefined, undefined, undefined, {
        bypassSocratic: Boolean(msgAttachments && msgAttachments.length > 0),
        attachments: msgAttachments ?? [],
        reuseMessageId: messageId,
      });
    }
  };

  useEffect(() => {
    const handleChatPromptEvent = async (e: Event) => {
      const customEvent = e as CustomEvent<{ prompt: string; reset?: boolean }>;
      if (customEvent.detail?.prompt) {
        let baseMsgs: any[] | undefined;
        if (customEvent.detail.reset) {
          await resetChatRef.current();
          baseMsgs = [];
        }
        handleSendRef.current(customEvent.detail.prompt, undefined, undefined, baseMsgs);
      }
    };

    const handleChatPrefillEvent = (e: Event) => {
      const customEvent = e as CustomEvent<{ prompt: string }>;
      if (customEvent.detail?.prompt) {
        setInput(customEvent.detail.prompt);
      }
    };

    const handleResolveComment = (e: Event) => {
      const customEvent = e as CustomEvent<{ projectId: string; fileName: string; comment: Comment }>;
      if (customEvent.detail?.comment) {
        const { projectId, fileName, comment } = customEvent.detail;

        if (onLayoutModeChange) {
          onLayoutModeChange('chat-focused');
        }

        const contextLine = comment.context ? `Surrounding Context / Location: "${comment.context}"\n` : '';
        const prompt = `Please resolve the following comment on file "${fileName}" in project "${projectId}":
Comment ID: "${comment.id}"
Comment Text: "${comment.text}"
Anchor Text: "${comment.anchorText}"
${contextLine}
Please propose a code revision using the exact XML tag format:
<PROPOSE_REVISION>
{
  "projectId": "${projectId}",
  "fileName": "${fileName}",
  "commentIds": ["${comment.id}"],
  "original": "the exact text segment from the file to replace",
  "replacement": "the new text replacement resolving this comment",
  "explanation": "Brief explanation of how the comment was addressed"
}
</PROPOSE_REVISION>

CRITICAL TARGETING INSTRUCTION:
- If the Anchor Text is short, a single number or common word (e.g. "${comment.anchorText}"), do NOT use just "${comment.anchorText}" as the "original" field if it appears in multiple places in the file. Instead, expand "original" to include the unique surrounding line or phrase (e.g. from the Surrounding Context above) so that only this specific occurrence in the document is modified, and other occurrences elsewhere in the file are left unchanged.
- Make sure the "original" field matches the text to replace exactly. Output only valid JSON inside the tag, and do not include markdown blocks inside the XML tags themselves.
- Do NOT output the entire file content in the "replacement" field. Only specify the exact text segment to replace in "original", and the new replacement text in "replacement", to make it easy for the user to review the diff and prevent token limit truncation.
- Even if the comment is already addressed in the file, you MUST still output the <PROPOSE_REVISION> tag with the current/updated text in "replacement" and the comment ID in "commentIds" so the user can approve it to close the comment. Do not just reply with plain text saying the comment is already resolved.`;
        handleSend(prompt);
      }
    };

    const handleResolveAllComments = (e: Event) => {
      const customEvent = e as CustomEvent<{ projectId: string; fileName: string; comments: Comment[] }>;
      if (customEvent.detail?.comments && customEvent.detail.comments.length > 0) {
        const { projectId, fileName, comments } = customEvent.detail;

        if (onLayoutModeChange) {
          onLayoutModeChange('chat-focused');
        }

        const commentsList = comments.map(c => {
          const ctx = c.context ? ` | Context: "${c.context}"` : '';
          return `- Comment ID: "${c.id}": "${c.text}" on anchor text: "${c.anchorText}"${ctx}`;
        }).join('\n');

        const prompt = `Please address all open comments in file "${fileName}" in project "${projectId}".
Here are the comments to resolve:
${commentsList}

Please propose the updated file contents using the exact XML tag format:
<PROPOSE_REVISION>
{
  "projectId": "${projectId}",
  "fileName": "${fileName}",
  "commentIds": ${JSON.stringify(comments.map(c => c.id))},
  "original": "the exact original text segment covering these comments",
  "replacement": "the updated text segment resolving these comments",
  "explanation": "Brief explanation of how all comments were addressed"
}
</PROPOSE_REVISION>

CRITICAL TARGETING INSTRUCTION:
- For any comments where the anchor text is short, a number, or not unique in the document, expand the "original" field of your proposed revision to include the unique surrounding line or phrase from the context so that only the intended section is modified without altering unintended matching text elsewhere in the file.
- Make sure the "original" field matches the text to replace exactly. Output only valid JSON inside the tag, and do not include markdown blocks inside the XML tags themselves.
- You should propose targeted revisions using the 'original' and 'replacement' fields. Do NOT put the entire file content in 'replacement'; keep changes minimal and targeted. If changes are non-contiguous, you can output multiple separate <PROPOSE_REVISION> tags (one for each targeted section) so that each change can be reviewed as a clean diff and to avoid token limit truncation.
- Even if some or all comments are already addressed in the file, you MUST still output the <PROPOSE_REVISION> tag(s) listing the comment IDs in "commentIds" so the user can approve them to close the comments.`;
        handleSend(prompt);
      }
    };

    window.addEventListener('productos:chat-send-prompt', handleChatPromptEvent);
    window.addEventListener('productos:chat-prefill-prompt', handleChatPrefillEvent);
    window.addEventListener('productos:resolve-comment', handleResolveComment);
    window.addEventListener('productos:resolve-all-comments', handleResolveAllComments);

    return () => {
      window.removeEventListener('productos:chat-send-prompt', handleChatPromptEvent);
      window.removeEventListener('productos:chat-prefill-prompt', handleChatPrefillEvent);
      window.removeEventListener('productos:resolve-comment', handleResolveComment);
      window.removeEventListener('productos:resolve-all-comments', handleResolveAllComments);
    };
  }, [handleSend, onLayoutModeChange]);

  useEffect(() => {
    const statusMarkers = [
      'Ready.', 'OK.', 'Done.', 'Standing by.', 'Waiting.', 'Idle.',
      'Complete.', 'Ready for input.', 'Confirmed.', 'Acknowledged.',
      '✓'
    ];

    let pendingDelta = '';
    let batchTimeout: NodeJS.Timeout | null = null;

    const flushDelta = () => {
      if (!pendingDelta) return;
      if (!activeAssistantMessageIdRef.current) {
        pendingDelta = '';
        return;
      }

      const deltaToProcess = pendingDelta;
      pendingDelta = '';
      batchTimeout = null;

      // Filter out status noise from the combined delta
      const trimmedDelta = deltaToProcess.trim();
      if (statusMarkers.includes(trimmedDelta)) {
        return;
      }

      setMessages(prev => {
        if (!activeAssistantMessageIdRef.current) return prev;
        const last = prev[prev.length - 1];
        if (last && last.role === 'assistant' && last.id === activeAssistantMessageIdRef.current) {
          let newContent = last.content + deltaToProcess;

          // Clean up status markers from the end of content
          for (const marker of statusMarkers) {
            const markerWithNewline = '\n' + marker;
            if (newContent.endsWith(markerWithNewline)) {
              newContent = newContent.slice(0, -markerWithNewline.length);
            } else if (newContent === marker) {
              newContent = '';
            }
          }

          return [
            ...prev.slice(0, -1),
            { ...last, content: newContent }
          ];
        }
        return prev;
      });
    };

    const setupListener = async () => {
      const unlisten = await appApi.listen<string>('chat-delta', (event) => {
        pendingDelta += event.payload;

        if (!batchTimeout) {
          batchTimeout = setTimeout(flushDelta, 50);
        }
      });
      return unlisten;
    };

    const unlistenPromise = setupListener();
    return () => {
      unlistenPromise.then(f => f());
      if (batchTimeout) clearTimeout(batchTimeout);
    };
  }, []);

  // Listen for external send-user-message events (e.g. "Create Presentation from this File" action)
  const handleSendRef = useRef(handleSend);
  handleSendRef.current = handleSend;
  const setMessagesRef = useRef(setMessages);
  setMessagesRef.current = setMessages;
  const setInputRef = useRef(setInput);
  setInputRef.current = setInput;

  useEffect(() => {
    let unlistenSend: (() => void) | undefined;
    let unlistenPrefill: (() => void) | undefined;

    const setup = async () => {
      unlistenSend = await appApi.listen('chat:send-user-message', async (event: any) => {
        const payload = event.payload as {
          content: string;
          reset?: boolean;
          skillId?: string;
          skillParams?: Record<string, string>;
        };

        let baseMsgs: any[] | undefined;
        if (payload.reset) {
          await resetChatRef.current();
          baseMsgs = [];
        }

        handleSendRef.current(payload.content, payload.skillId, payload.skillParams, baseMsgs);
      });

      unlistenPrefill = await appApi.listen('chat:prefill-query', (event: any) => {
        const payload = event.payload as {
          content: string;
        };
        setInputRef.current(payload.content);
      });
    };
    setup();
    return () => {
      if (unlistenSend) unlistenSend();
      if (unlistenPrefill) unlistenPrefill();
    };
  }, []);

  // Listen for background agent execution status and trace events
  useEffect(() => {
    let unlistenStatus: (() => void) | undefined;
    let unlistenTrace: (() => void) | undefined;

    const setupAgentListeners = async () => {
      unlistenStatus = await appApi.listen('agent-status', async (event: any) => {
        const payload = event?.payload;
        if (!payload) return;
        const currentProjId = activeProjectRef.current?.id || 'default';
        if (payload.projectId && payload.projectId !== currentProjId && payload.projectId !== 'default') {
          return;
        }

        if (payload.status === 'running') {
          setIsAgentRunning(true);
          if (payload.startedAt) setAgentStartedAt(payload.startedAt);
          if (payload.lastTrace) setAgentLastTrace(payload.lastTrace);
          if (activeSendRequestRef.current === null) {
            isBackgroundRunRef.current = true;
            isLoadingRef.current = true;
            setIsLoading(true);
          }
        } else if (payload.status === 'idle') {
          setIsAgentRunning(false);
          if (activeSendRequestRef.current !== null) {
            pendingIdleEventRef.current = {
              runId: activeSendRequestRef.current,
              payload,
            };
          } else if (isBackgroundRunRef.current) {
            isBackgroundRunRef.current = false;
            const idleRunId = runIdRef.current;
            try {
              await reconcileBackgroundCompletionRef.current(payload, idleRunId);
            } finally {
              // Only release loading if no new run took over while reconciling.
              if (runIdRef.current === idleRunId && !isBackgroundRunRef.current && activeSendRequestRef.current === null) {
                isLoadingRef.current = false;
                setIsLoading(false);
              }
            }
          }
        }
      });

      unlistenTrace = await appApi.listen('trace-log', (event: any) => {
        const msg = event?.payload?.message || (typeof event?.payload === 'string' ? event.payload : '');
        if (msg) {
          setAgentLastTrace(msg);
        }
      });
    };

    setupAgentListeners();

    return () => {
      if (unlistenStatus) unlistenStatus();
      if (unlistenTrace) unlistenTrace();
    };
  }, [toast]);

  const hasDraggedFiles = (e: React.DragEvent) =>
    Array.from(e.dataTransfer?.types || []).includes('Files');

  const handleChatDragEnter = (e: React.DragEvent<HTMLDivElement>) => {
    if (layoutMode === 'hidden' || !hasDraggedFiles(e)) return;
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current += 1;
    setIsDraggingFiles(true);
  };

  const handleChatDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (layoutMode === 'hidden' || !hasDraggedFiles(e)) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = 'copy';
    }
    if (!isDraggingFiles) {
      setIsDraggingFiles(true);
    }
  };

  const handleChatDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    if (layoutMode === 'hidden' || !hasDraggedFiles(e)) return;
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
    if (dragCounterRef.current === 0) {
      setIsDraggingFiles(false);
    }
  };

  const handleChatDrop = (e: React.DragEvent<HTMLDivElement>) => {
    if (layoutMode === 'hidden' || !hasDraggedFiles(e)) return;
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current = 0;
    setIsDraggingFiles(false);
    if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
      void addImageFiles(e.dataTransfer.files, 'drop');
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = Array.from(e.clipboardData?.items || []);
    const imageFiles: File[] = [];
    for (const item of items) {
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) imageFiles.push(file);
      }
    }
    if (imageFiles.length > 0) {
      e.preventDefault();
      void addImageFiles(imageFiles, 'paste');
    }
  };

  const hasSendableContent = Boolean(input.trim()) || readyAttachments.length > 0;
  const isVisionBlocked = readyAttachments.length > 0 && visionCapability.status === 'unsupported';
  const sendDisabled =
    !hasSendableContent ||
    isVisionBlocked ||
    isProcessingAttachments ||
    (isLoading && messageQueue.length >= 5);

  return (
    <div
      data-testid="chat-panel"
      onDragEnter={handleChatDragEnter}
      onDragOver={handleChatDragOver}
      onDragLeave={handleChatDragLeave}
      onDrop={handleChatDrop}
      className="relative flex h-full flex-col overflow-hidden bg-card"
    >
      <ChatDropOverlay visible={isDraggingFiles && layoutMode !== 'hidden'} />
      <FileFormDialog
        open={fileDialogOpen}
        onOpenChange={setFileDialogOpen}
        onSubmit={handleFileCreate}
        projectName={activeProject?.name}
      />

      <ConfirmationDialog
        open={showNewChatConfirm}
        onOpenChange={setShowNewChatConfirm}
        title="Start New Chat"
        description="Are you sure you want to start a new chat? Your current conversation history will be cleared from this view."
        confirmText="Start New Chat"
        onConfirm={confirmNewChat}
      />

      {/* Header */}
      <div className="shrink-0 h-12 border-b border-border bg-background flex items-center px-3 sm:px-4 relative z-10">
        <div className="flex w-full items-center justify-between gap-1.5 sm:gap-2 min-w-0 flex-nowrap">
          <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 flex-1 overflow-hidden">
            {/* Skill Selector */}
            <Select value={activeSkillId || 'no-skill'} onValueChange={(val) => setActiveSkillId(val === 'no-skill' ? undefined : val)}>
              <SelectTrigger className="h-8 w-24 sm:w-28 md:w-32 max-w-[130px] shrink min-w-0 rounded border border-border bg-background text-xs hover:bg-muted focus:ring-0 overflow-hidden">
                <Star className={`w-3 h-3 mr-1.5 shrink-0 ${activeSkillId ? 'text-amber-500 fill-amber-500' : 'text-muted-foreground'}`} />
                <SelectValue placeholder="Skill" />
              </SelectTrigger>
              <SelectContent className="border-border bg-popover shadow-md">
                <SelectItem value="no-skill" className="text-xs">No Skill</SelectItem>
                {skills.map(skill => (
                  <SelectItem key={skill.id} value={skill.id} className="text-xs">{skill.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>

            {/* Provider Selector */}
            <Select value={activeProvider} onValueChange={handleProviderChange}>
              <SelectTrigger className="group h-8 w-24 sm:w-28 md:w-36 max-w-[145px] shrink min-w-0 rounded border border-border bg-background px-2 text-xs hover:bg-muted focus:ring-0 overflow-hidden">
                <div className="flex items-center gap-1.5 overflow-hidden">
                  <div className="shrink-0 p-0.5 rounded bg-muted text-foreground">
                    <Cpu className="w-3 h-3" />
                  </div>
                  <SelectValue className="truncate">
                    {(() => {
                      const label = providerLabels[activeProvider];
                      if (label) return label;

                      if (activeProvider.startsWith('custom-') && globalSettings?.customClis) {
                        const id = activeProvider.startsWith('custom-custom-')
                          ? activeProvider.replace('custom-custom-', '')
                          : activeProvider.replace('custom-', '');
                        const cli = globalSettings.customClis.find((c: any) => c.id === id || c.id === `custom-${id}`);
                        if (cli) return cli.name;
                      }

                      return activeProvider.replace('custom-', '');
                    })()}
                  </SelectValue>
                </div>
              </SelectTrigger>
              <SelectContent className="w-[220px] border-border bg-popover shadow-md">
                <SelectGroup>
                  <SelectLabel className="text-2xs text-muted-foreground font-bold px-3 py-2 uppercase tracking-wider bg-muted/50">Cloud Engine</SelectLabel>

                  {/* Hosted API */}
                  <SelectItem value="hostedApi" className="text-xs py-2.5" disabled={!availableProviders.includes('hostedApi')}>
                    <div className="flex items-center gap-2">
                      <div className="w-1.5 h-1.5 rounded-full bg-blue-500" />
                      Claude API {!availableProviders.includes('hostedApi') ? '(setup)' : ''}
                    </div>
                  </SelectItem>

                  {/* Claude CLI */}
                  <SelectItem value="claudeCode" className="text-xs py-2.5" disabled={!availableProviders.includes('claudeCode')}>
                    <div className="flex items-center gap-2">
                      <div className="w-1.5 h-1.5 rounded-full bg-orange-500" />
                      Claude CLI {!availableProviders.includes('claudeCode') ? '(setup)' : ''}
                    </div>
                  </SelectItem>

                  {/* Gemini CLI / Antigravity */}
                  <SelectItem value="geminiCli" className="text-xs py-2.5" disabled={!availableProviders.includes('geminiCli')}>
                    <div className="flex items-center gap-2">
                      <div className="w-1.5 h-1.5 rounded-full bg-teal-500" />
                      Google {!availableProviders.includes('geminiCli') ? '(setup)' : ''}
                    </div>
                  </SelectItem>

                  {/* OpenAI CLI / ChatGPT */}
                  <SelectItem value="openAiCli" className="text-xs py-2.5" disabled={!availableProviders.includes('openAiCli')}>
                    <div className="flex items-center gap-2">
                      <div className="w-1.5 h-1.5 rounded-full bg-green-500" />
                      OpenAI {!availableProviders.includes('openAiCli') ? '(setup)' : ''}
                    </div>
                  </SelectItem>
                </SelectGroup>

                <SelectGroup>
                  <SelectLabel className="text-2xs text-muted-foreground font-bold px-3 py-2 border-t border-border mt-1 uppercase tracking-wider bg-muted/50">Local Engine</SelectLabel>
                  <SelectItem value="ollama" className="text-xs py-2.5" disabled={!availableProviders.includes('ollama')}>
                    <div className="flex items-center gap-2">
                      <div className="w-1.5 h-1.5 rounded-full bg-purple-500" />
                      Ollama {!availableProviders.includes('ollama') ? '(setup)' : ''}
                    </div>
                  </SelectItem>
                </SelectGroup>

                {(globalSettings?.customClis?.length || 0) > 0 && (
                  <SelectGroup>
                    <SelectLabel className="text-2xs text-muted-foreground font-bold px-2 py-1.5 border-t mt-1 uppercase tracking-wider">Custom</SelectLabel>
                    {globalSettings?.customClis?.map((cli: any) => {
                      const val = cli.id.startsWith('custom-') ? cli.id : `custom-${cli.id}`;
                      const configured = availableProviders.includes(val);
                      return (
                        <SelectItem key={cli.id} value={val} className="text-xs" disabled={!configured}>
                          {cli.name}{!configured ? ' (setup)' : ''}
                        </SelectItem>
                      );
                    })}
                  </SelectGroup>
                )}
              </SelectContent>
            </Select>

            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8 shrink-0 rounded border border-border bg-background text-muted-foreground transition-all hover:bg-muted hover:text-primary"
              onClick={handleNewChat}
              title="New Chat"
            >
              <PlusCircle className="w-4 h-4" />
            </Button>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0 justify-end flex-nowrap">
            {(isLoading || isAgentRunning) && (
              <div
                className="flex items-center gap-1.5 px-2 py-0.5 sm:px-2.5 sm:py-1 rounded-full bg-primary/10 border border-primary/25 text-2xs text-primary font-medium animate-pulse cursor-pointer shrink-0"
                onClick={() => setShowLogs(true)}
                title={agentLastTrace ? `Latest: ${agentLastTrace} (click to view logs)` : 'Agent is working in the background (click to view logs)'}
              >
                <span className="relative flex h-2 w-2 shrink-0">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-primary opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-primary"></span>
                </span>
                <span className="truncate max-w-[110px]">Working{elapsedSeconds > 0 ? ` (${formatElapsed(elapsedSeconds)})` : '...'}</span>
              </div>
            )}

            <Button
              variant="ghost"
              size="icon"
              className={`h-8 w-8 shrink-0 rounded border transition-all ${showLogs ? 'border-primary/20 bg-primary/10 text-primary' : 'border-border bg-background text-muted-foreground hover:bg-muted'}`}
              onClick={() => setShowLogs(!showLogs)}
              title="Toggle Trace Logs"
            >
              <Terminal className="w-3.5 h-3.5" />
            </Button>

            <div className="flex items-center gap-0.5 sm:gap-1 ml-0.5 pl-1.5 sm:pl-2 border-l border-border shrink-0">
              <Button
                variant="ghost"
                size="icon"
                className={`h-7 w-7 shrink-0 rounded transition-all ${layoutMode === 'split' ? 'bg-primary/10 text-primary font-semibold' : 'text-muted-foreground hover:bg-muted'}`}
                onClick={() => onLayoutModeChange?.('split')}
                title="Split View"
              >
                <Columns className="w-3.5 h-3.5" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                className={`h-7 w-7 shrink-0 rounded transition-all ${layoutMode === 'chat-focused' ? 'bg-primary/10 text-primary font-semibold' : 'text-muted-foreground hover:bg-muted'}`}
                onClick={() => onLayoutModeChange?.('chat-focused')}
                title="Focused Chat View"
              >
                <LayoutDashboard className="w-3.5 h-3.5" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7 shrink-0 rounded text-muted-foreground hover:bg-red-500/10 hover:text-red-500 transition-all"
                onClick={onToggleChat}
                title="Hide Chat"
              >
                <X className="w-3.5 h-3.5" />
              </Button>
            </div>
          </div>
        </div>
      </div>

      <ContextMenu onOpenChange={(open: boolean) => {
        if (open) {
          const selection = window.getSelection()?.toString();
          if (selection && selection.trim().length > 0) {
            setSelectedText(selection);
          }
        }
      }}>
        <ContextMenuTrigger className="flex-1 flex flex-col min-h-0 min-w-0 overflow-hidden relative outline-none">
          <div className="flex-1 flex flex-col min-h-0 min-w-0 overflow-hidden relative">
            <ScrollArea className="flex-1 px-4 sm:px-6 py-5 min-w-0" ref={scrollRef}>
              <div className="mx-auto max-w-4xl space-y-8 pb-6 w-full min-w-0">
                <AnimatePresence initial={false}>
                  {messages.map((message) => {
                    if (isLoading && message.role === 'assistant' && message.content.trim() === '') {
                      return null;
                    }
                    return (
                      <MessageItem
                        key={message.id}
                        message={message}
                        renderContent={renderMessageContent}
                        onRetry={message.role === 'user' ? handleRetry : undefined}
                      />
                    );
                  })}
                </AnimatePresence>

                {/* Socratic PM Intelligence Clarification Card */}
                {socraticState && socraticState.active && (
                  <SocraticGrillCard
                    mode={socraticState.mode}
                    artifactType={socraticState.artifactType}
                    topic={socraticState.topic}
                    step={socraticState.step}
                    totalSteps={socraticState.totalSteps}
                    currentQuestion={socraticState.questions[socraticState.step - 1]}
                    isLoading={isLoading}
                    onAcceptProposal={handleAcceptSocraticProposal}
                    onBypassProposal={handleBypassSocraticProposal}
                    onAnswer={handleSocraticAnswer}
                    onSkipTurn={handleSocraticSkipTurn}
                    onBypassImmediately={handleSocraticBypassImmediately}
                  />
                )}


                {/* Quick Action Chips — show when conversation is fresh */}
                {messages.length === 1 && !isLoading && (
                  <motion.div
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: 0.3 }}
                    className="flex flex-wrap gap-2 pt-2"
                  >
                    {[
                      { icon: Wrench, label: 'Create a workflow', prompt: 'Create a workflow to ' },
                      { icon: Zap, label: 'Create a skill', prompt: 'Create a skill for ' },
                      { icon: Plug, label: 'Install MCP server', prompt: 'Install MCP server ' },
                      { icon: Cpu, label: 'Configure LLM', prompt: 'Configure LLM provider ' },
                      { icon: Play, label: 'Schedule workflow', prompt: 'schedule #workflow-name daily' },
                    ].map((action) => (
                      <button
                        key={action.label}
                        onClick={() => setInput(action.prompt)}
                        className="flex items-center gap-1.5 rounded border border-border bg-muted/40 px-3 py-1.5 text-xs text-muted-foreground transition-all duration-200 hover:bg-muted hover:text-foreground"
                      >
                        <action.icon className="w-3.5 h-3.5 text-primary" />
                        {action.label}
                      </button>
                    ))}
                  </motion.div>
                )}

                {(isLoading || isAgentRunning) && (
                  <motion.div
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    className="flex gap-4"
                  >
                    <div className="shrink-0 pt-0.5">
                      <Avatar className="h-7 w-7 border border-border shadow-none">
                        <AvatarFallback className="bg-muted text-muted-foreground border border-border/50 text-xs font-semibold">
                          <Bot className="w-3.5 h-3.5" />
                        </AvatarFallback>
                      </Avatar>
                    </div>
                    <div className="flex flex-col gap-2 max-w-xl">
                      <div className="self-start rounded border border-border bg-muted/60 px-3.5 py-2.5 shadow-none space-y-2">
                        <div className="flex items-center gap-2">
                          <div className="flex gap-1.5">
                            {[0, 1, 2].map((i) => (
                              <motion.div
                                key={i}
                                animate={{
                                  scale: [1, 1.2, 1],
                                  opacity: [0.3, 1, 0.3],
                                }}
                                transition={{
                                  repeat: Infinity,
                                  duration: 1.2,
                                  delay: i * 0.2,
                                  ease: "easeInOut"
                                }}
                                className="w-1.5 h-1.5 bg-primary rounded-full"
                              />
                            ))}
                          </div>
                          <span className="text-xs font-medium text-foreground">
                            Agent working{elapsedSeconds > 0 ? ` (${formatElapsed(elapsedSeconds)})` : '...'}
                          </span>
                        </div>
                        {agentLastTrace && (
                          <div className="text-[11px] text-muted-foreground font-mono truncate max-w-md bg-background/50 px-2 py-1 rounded border border-border/40">
                            {agentLastTrace}
                          </div>
                        )}
                      </div>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={handleStop}
                        className="h-8 text-xs font-bold uppercase tracking-wider gap-2 text-destructive hover:bg-destructive/10 border-destructive/20 w-fit"
                      >
                        <Square className="w-3 h-3 fill-current" />
                        Stop Thinking
                      </Button>
                    </div>
                  </motion.div>
                )}

                {messageQueue.length > 0 && (
                  <motion.div
                    initial={{ opacity: 0, y: 5 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="flex justify-center pt-4"
                  >
                    <div className="flex items-center gap-2 rounded border border-border bg-muted px-3.5 py-2 text-2xs text-muted-foreground">
                      <Loader2 className="h-3 w-3 animate-spin text-primary shrink-0" />
                      <span>
                        {messageQueue.length} message{messageQueue.length > 1 ? 's' : ''} queued
                        {messageQueue.some((q) => (q.attachments?.length || 0) > 0)
                          ? ' (images pending)'
                          : ''}
                      </span>
                    </div>
                  </motion.div>
                )}
              </div>
            </ScrollArea>
            <TraceLogs isOpen={showLogs} onClose={() => setShowLogs(false)} />
          </div>
        </ContextMenuTrigger>
        <ContextMenuContent className="w-64">
          <ContextMenuItem onSelect={() => {
            if (selectedText && selectedText.trim().length > 0) {
              setFileDialogOpen(true);
            } else {
              toast({
                title: "No text selected",
                description: "Please select text from the chat to extract to a new file.",
                variant: "destructive"
              });
            }
          }}>
            Extract Selection to New File
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>

      {/* Input section */}
      <div className="z-20 border-t border-border bg-background px-4 pb-6 pt-3">
        <div className="group relative mx-auto max-w-4xl">
          <div className="mb-2 flex flex-wrap items-center gap-1.5 px-1 text-[10px] text-muted-foreground">
            <span className="font-bold uppercase tracking-[0.12em]">Try</span>
            {['@file for context', '#workflow actions', 'create artifact', 'run workflow'].map((hint) => (
              <button
                key={hint}
                type="button"
                onClick={() => setInput(hint.includes('@file') ? '@' : hint)}
                className="rounded border border-border bg-muted/50 px-2 py-0.5 transition-colors hover:bg-muted hover:text-foreground"
              >
                {hint}
              </button>
            ))}
          </div>
          {showFileSuggestions && (
            <div className="absolute bottom-full left-0 z-50 mb-2 w-64 overflow-hidden rounded border border-border bg-background shadow-lg animate-in fade-in slide-in-from-bottom-2">
              <div className="px-3 py-1.5 border-b border-border bg-muted/50">
                <span className="text-[9px] font-bold text-muted-foreground uppercase tracking-widest">Select File</span>
              </div>
              <div className="py-1 bg-background">
                {fileSuggestions.map((file) => (
                  <button
                    key={file}
                    className="w-full px-4 py-2 text-left text-xs hover:bg-muted transition-colors flex items-center justify-between group"
                    onClick={() => handleSelectSuggestion(file, 'file')}
                  >
                    <span className="truncate flex-1">{file}</span>
                    <span className="text-[10px] text-muted-foreground opacity-0 group-hover:opacity-100 transition-opacity">Enter</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {showWorkflowSuggestions && (
            <div className="absolute bottom-full left-0 z-50 mb-2 w-64 overflow-hidden rounded border border-border bg-background shadow-lg animate-in fade-in slide-in-from-bottom-2">
              <div className="px-3 py-1.5 border-b border-border bg-muted/50">
                <span className="text-[9px] font-bold text-muted-foreground uppercase tracking-widest">Select Workflow</span>
              </div>
              <div className="py-1 bg-background">
                {workflowSuggestions.map((workflow) => (
                  <button
                    key={workflow.id}
                    className="w-full px-4 py-2 text-left text-xs hover:bg-muted transition-colors flex items-center justify-between group"
                    onClick={() => handleSelectSuggestion(workflow.name, 'workflow')}
                  >
                    <span className="truncate flex-1">{workflow.name}</span>
                    <span className="text-[10px] text-muted-foreground opacity-0 group-hover:opacity-100 transition-opacity">Enter</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            multiple
            data-testid="chat-attach-image-input"
            className="hidden"
            onChange={(e) => {
              if (e.target.files && e.target.files.length > 0) {
                void addImageFiles(e.target.files, 'button');
              }
              e.target.value = '';
            }}
          />

          <VoiceRecorderBar
            status={voiceInput.status}
            elapsedSeconds={voiceInput.elapsedSeconds}
            interimTranscript={voiceInput.interimTranscript}
            onStop={voiceInput.stopRecording}
            onCancel={voiceInput.cancelRecording}
          />

          <ChatAttachmentStrip
            attachments={stagedAttachments}
            visionCapability={visionCapability}
            onRemove={removeAttachment}
            isSending={isLoading && stagedAttachments.length > 0}
          />

          <div className="relative z-10 rounded border border-border bg-muted/30 transition-all focus-within:border-primary focus-within:ring-1 focus-within:ring-primary">
            <Textarea
              ref={textareaRef}
              value={input}
              onChange={handleInputChange}
              onKeyDown={handleKeyDown}
              onPaste={handlePaste}
              placeholder="Ask Copilot, attach/paste images, or dictate a message..."
              data-testid="chat-input"
              className="min-h-[48px] max-h-36 resize-none border-0 bg-transparent px-3.5 pb-2 pt-3 text-xs font-normal shadow-none placeholder:text-muted-foreground/45 focus-visible:ring-0 focus-visible:ring-offset-0"
              disabled={isLoading && messageQueue.length >= 5} // Limit queue to 5
            />
            <div className="flex items-center justify-between gap-2 px-2 pb-2 pt-0.5">
              <div className="flex items-center gap-1">
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  data-testid="chat-attach-image-btn"
                  aria-label="Attach image reference"
                  title="Attach temporary image reference (PNG, JPEG, WebP, GIF)"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={stagedAttachments.length >= 4 || (isLoading && messageQueue.length >= 5)}
                  className="h-7 w-7 rounded text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  <ImagePlus className="h-3.5 w-3.5" />
                </Button>
                {stagedAttachments.length > 0 && (
                  <span className="text-[10px] font-medium text-muted-foreground">
                    {stagedAttachments.length}/4
                  </span>
                )}
              </div>

              <div className="flex items-center gap-1.5">
                <VoiceRecorderControls
                  status={voiceInput.status}
                  elapsedSeconds={voiceInput.elapsedSeconds}
                  interimTranscript={voiceInput.interimTranscript}
                  selectedLocale={voiceInput.selectedLocale}
                  effectiveLocale={voiceInput.effectiveLocale}
                  onSelectLocale={voiceInput.setSelectedLocale}
                  onStart={voiceInput.startRecording}
                  onStop={voiceInput.stopRecording}
                  onCancel={voiceInput.cancelRecording}
                  disabled={isLoading && messageQueue.length >= 5}
                />
                <Button
                  size="icon"
                  onClick={() => handleSend()}
                  data-testid="chat-send"
                  disabled={sendDisabled}
                  className={`h-7 w-7 rounded transition-all shadow-none ${!sendDisabled
                    ? 'bg-primary hover:bg-primary/90 text-white hover:scale-105 active:scale-95'
                    : 'bg-muted text-muted-foreground'
                    }`}
                >
                  {isLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                </Button>
              </div>
            </div>
          </div>
        </div>

      </div>
    </div>
  );
}
