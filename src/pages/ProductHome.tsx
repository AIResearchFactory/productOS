import { useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Button } from '@/components/ui/button';
import { FileText, Sparkles, Workflow, FolderPlus, Settings, Activity, ArrowRight, Layers, CheckCircle2, ChevronRight } from 'lucide-react';
import { Artifact } from '@/api/types';
import { appApi } from '@/api/app';
import { telemetryApi } from '@/api/server';

interface Document {
  id: string;
  name: string;
  type: string;
  content: string;
  confidence?: number;
}

interface ProductHomeProps {
  product: { id: string; name: string; description?: string; documents?: Document[] } | null;
  workflows?: { id: string; name: string; status?: string }[];
  onOpenFile?: (doc: Document) => void;
  onOpenChat?: () => void;
  onCreateProduct?: () => void;
  onOpenProductSettings?: () => void;
  onTabChange?: (tab: string) => void;
  onSendPrompt?: (prompt: string, reset?: boolean) => void;
  artifacts?: Artifact[];
}

export default function ProductHome({
  product,
  workflows = [],
  onOpenFile,
  onOpenChat,
  onCreateProduct,
  onOpenProductSettings,
  onTabChange,
  onSendPrompt,
  artifacts = [],
}: ProductHomeProps) {
  const [showStatusDetails, setShowStatusDetails] = useState(false);
  const [dismissBanner, setDismissBanner] = useState(false);
  const [localCompetitorsCreated, setLocalCompetitorsCreated] = useState(false);

  if (!product) {
    return (
      <div className="flex h-full items-center justify-center bg-transparent p-8">
        <div className="max-w-xl rounded-[32px] border border-border bg-card p-8 text-center shadow-sm cozy-card">
          <div className="mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/10 text-primary">
            <FolderPlus className="h-7 w-7" />
          </div>
          <h1 className="text-2xl font-bold text-foreground">Create your first product</h1>
          <p className="mt-3 text-sm leading-6 text-muted-foreground">
            ProductOS works best when every product has a focused home for files, artifacts, workflows, and Copilot actions.
          </p>
          <Button onClick={onCreateProduct} className="mt-6 rounded-xl bg-[#394e48] text-white hover:bg-[#48635b]">
            Start a new product
            <ArrowRight className="ml-2 h-4 w-4" />
          </Button>
        </div>
      </div>
    );
  }

  const documents = product.documents?.filter(doc => doc.type !== 'chat' && !doc.name.endsWith('/')) ?? [];
  const nextAction = documents.length === 0
    ? 'Create or import the first product document.'
    : workflows.length === 0
      ? 'Turn a repeatable task into a workflow.'
      : 'Ask Copilot to summarize the latest product state.';

  const artifactStats = artifacts.reduce((acc, art) => {
    acc[art.artifactType] = (acc[art.artifactType] || 0) + 1;
    return acc;
  }, {} as Record<string, number>);

  const artifactLabels: Record<string, string> = {
    roadmap: 'Roadmaps',
    product_vision: 'Visions',
    one_pager: 'One-pagers',
    prd: 'PRDs',
    initiative: 'Initiatives',
    competitive_research: 'Research',
    user_story: 'Stories',
    insight: 'Insights',
    presentation: 'Decks',
    pr_faq: 'PR FAQs',
    blog: 'Blogs'
  };

  const artifactBreakdown = Object.entries(artifactStats)
    .filter(([_, count]) => count > 0)
    .map(([type, count]) => `${count} ${artifactLabels[type] || type}`)
    .join(', ');

  const stats = [
    { label: 'Files', value: documents.length, icon: FileText },
    { label: 'Artifacts', value: artifacts.length, icon: Layers, breakdown: artifactBreakdown },
    { label: 'Workflows', value: workflows.length, icon: Workflow },
  ];

  const recommendedTasks = [
    {
      id: "analyze_recordings",
      title: "Analyze user interview recordings",
      description: "Extract insights, pain points, and feature requests from raw transcripts.",
      prompt: "I want to analyze user interview recordings for this product. Can you help me extract insights, pain points, and feature requests?"
    },
    {
      id: "create_prd",
      title: "Create a PRD",
      description: "Draft a comprehensive Product Requirements Document for a new initiative.",
      prompt: "I need to create a new PRD. Please help me draft a comprehensive document including context, goals, user stories, and technical requirements."
    },
    {
      id: "market_research",
      title: "Market research analysis",
      description: "Synthesize market research from analysts like Gartner and Forrester.",
      prompt: "Can you help me synthesize market research for this product category, specifically looking for reports from Gartner and Forrester?"
    },
    {
      id: "draft_launch",
      title: "Draft launch initiative",
      description: "Plan the go-to-market strategy for a specific feature or release.",
      prompt: "I'm planning a new launch initiative. Can you help me draft a go-to-market strategy including timeline and key milestones?"
    }
  ];

  const handleTaskClick = (taskId: string, prompt: string) => {
    telemetryApi.track('ui.button_clicked', { buttonId: taskId, location: 'product_home' });
    if (onSendPrompt) {
      onSendPrompt(prompt);
    } else if (onOpenChat) {
      onOpenChat();
    }
  };

  const isReady = documents.length > 0 && workflows.length > 0;

  const hasPersonas = documents.some(d => d.name.toLowerCase() === 'personas.md');
  const hasCompetitors = localCompetitorsCreated || documents.some(d => d.name.toLowerCase() === 'competitors.md');
  const showContextWarning = !dismissBanner && (!hasPersonas || !hasCompetitors);

  const handleCreatePersonas = async () => {
    if (!product) return;
    try {
      const prompt = `Please analyze the existing files and documents in this project to identify any information about target user personas, customer profiles, target audience, or buyer roles.

If you find persona or user role information in the existing project files:
1. Synthesize that information into clear, structured personas tailored specifically to this product.
2. Create or update the \`personas.md\` file at the root of the project with these personas (including Role, Jobs to be done, Pain points, and Success criteria for each).

If there is NO persona information in the existing project files:
1. Ask me a few guiding questions to clarify our target users and buyers so that we capture at least 2 distinct personas (specifically a User persona and a Buyer persona).
2. Once I answer, draft and create the relevant \`personas.md\` file at the root of the project.`;

      if (onSendPrompt) {
        onSendPrompt(prompt, true);
      } else {
        window.dispatchEvent(new CustomEvent('productos:chat-send-prompt', { detail: { prompt, reset: true } }));
      }
    } catch (err) {
      console.error('Failed to initiate persona creation chat:', err);
    }
  };

  const handleCreateCompetitors = async () => {
    if (!product) return;
    try {
      const content = `# Competitive Landscape\n\n| Competitor | Positioning | Strengths | Weaknesses |\n| --- | --- | --- | --- |\n| Competitor A | Enterprise PM Tool | Deep integrations | Complex UX |\n| Competitor B | Lightweight Docs | Fast editing | Limited workflow AI |\n\n## Strategic Differentiation\n- OKF-native AI agent context layer\n`;
      await appApi.writeMarkdownFile(product.id, 'competitors.md', content);
      const settings = await appApi.getProjectSettings(product.id);
      if (settings) {
        await appApi.saveProjectSettings(product.id, settings);
      }
      setLocalCompetitorsCreated(true);
    } catch (err) {
      console.error('Failed to create competitors.md:', err);
    }
  };

    return (
      <div data-testid="product-home" className="h-full overflow-auto bg-transparent p-4 sm:p-6 lg:p-8">
        <div className="mx-auto max-w-6xl space-y-6">
          {showContextWarning && (
            <div className="rounded-[24px] border border-amber-500/20 bg-amber-500/10 p-5 text-amber-900 dark:text-amber-200 shadow-sm">
              <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-start gap-3">
                  <div className="mt-0.5 rounded-xl bg-amber-500/20 p-2 text-amber-600 dark:text-amber-400">
                    <Sparkles className="h-5 w-5" />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold tracking-tight">Improve your AI Agent Context</h3>
                    <p className="mt-1 text-xs text-amber-700 dark:text-amber-300 max-w-2xl leading-relaxed">
                      Your project is missing {!hasPersonas && !hasCompetitors ? 'personas.md and competitors.md' : !hasPersonas ? 'personas.md' : 'competitors.md'}. Seeding these files enables AI agents to generate targeted PRDs and market-aligned deliverables.
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {!hasPersonas && (
                    <Button size="sm" onClick={handleCreatePersonas} className="rounded-xl bg-amber-600 text-white hover:bg-amber-700 h-8 text-xs font-semibold">
                      + Add Personas
                    </Button>
                  )}
                  {!hasCompetitors && (
                    <Button size="sm" onClick={handleCreateCompetitors} className="rounded-xl bg-amber-600 text-white hover:bg-amber-700 h-8 text-xs font-semibold">
                      + Add Competitors
                    </Button>
                  )}
                  <Button size="sm" variant="ghost" onClick={() => setDismissBanner(true)} className="rounded-xl text-xs text-amber-700 dark:text-amber-300 hover:bg-amber-500/20">
                    Dismiss
                  </Button>
                </div>
              </div>
            </div>
          )}

          <div className="rounded-[28px] border border-border bg-card p-6 shadow-sm cozy-card">
            <div className="flex flex-col gap-6 lg:flex-row lg:items-start lg:justify-between">
              <div className="max-w-3xl">
                <div className="relative inline-block">
                  <button
                    onClick={() => setShowStatusDetails(!showStatusDetails)}
                    className={`mb-4 inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-semibold transition-all ${
                      isReady
                        ? 'border-emerald-500/20 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20'
                        : 'border-amber-500/20 bg-amber-500/10 text-amber-700 dark:text-amber-300 hover:bg-amber-500/20'
                    }`}
                  >
                    <span className={`h-2 w-2 rounded-full ${isReady ? 'bg-emerald-400' : 'bg-amber-400 animate-pulse'}`} />
                    Product home
                  </button>
 
                  <AnimatePresence>
                    {showStatusDetails && (
                      <>
                        <div
                          className="fixed inset-0 z-40 cursor-default"
                          onClick={() => setShowStatusDetails(false)}
                        />
                        <motion.div
                          initial={{ opacity: 0, y: 10, scale: 0.95 }}
                          animate={{ opacity: 1, y: 0, scale: 1 }}
                          exit={{ opacity: 0, y: 10, scale: 0.95 }}
                          className="absolute left-0 top-full z-50 mt-1 w-72 rounded-2xl border border-border bg-card p-4 shadow-xl"
                        >
                          <h3 className="mb-3 text-xs font-bold uppercase tracking-wider text-muted-foreground">Product Readiness</h3>
                          <div className="space-y-2">
                            {[
                              ['Workspace created', true],
                              ['Product files added', documents.length > 0],
                              ['Workflows defined', workflows.length > 0],
                            ].map(([label, ready]) => (
                              <div key={String(label)} className="flex items-center justify-between rounded-xl border border-border bg-muted/50 px-3 py-2">
                                <span className="text-xs text-foreground">{label}</span>
                                <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ${ready ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400' : 'bg-muted text-muted-foreground'}`}>
                                  <CheckCircle2 className="h-3 w-3" />
                                  {ready ? 'READY' : 'NEXT'}
                                </span>
                              </div>
                            ))}
                          </div>
                          {isReady && (
                            <div className="mt-4 flex items-center gap-2 rounded-xl bg-emerald-500/10 p-3 text-emerald-700 dark:text-emerald-400">
                              <Sparkles className="h-4 w-4 shrink-0" />
                              <p className="text-[11px] font-medium leading-tight">Your product workspace is fully optimized and ready for action.</p>
                            </div>
                          )}
                        </motion.div>
                      </>
                    )}
                  </AnimatePresence>
                </div>
                <h1 className="text-balance text-2xl font-bold tracking-tight text-foreground sm:text-3xl lg:text-4xl">{product.name}</h1>
                <p className="mt-3 max-w-2xl text-sm leading-7 text-muted-foreground">
                  {product.description || 'A focused command center for this product: files, structured artifacts, workflows, research history, and Copilot.'}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" onClick={onOpenProductSettings} className="rounded-xl border-border bg-card text-foreground hover:bg-muted">
                  <Settings className="mr-2 h-4 w-4" />
                  Product settings
                </Button>
                <Button onClick={onOpenChat} className="rounded-xl bg-[#394e48] text-white hover:bg-[#48635b]">
                  <Sparkles className="mr-2 h-4 w-4" />
                  Ask Copilot
                </Button>
              </div>
            </div>
 
          <div className="mt-6 grid gap-3 sm:grid-cols-3">
            {stats.map((stat) => (
              <div key={stat.label} className="rounded-2xl border border-border bg-card p-4 cozy-card">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#394e48]/25 text-emerald-300">
                    <stat.icon className="h-5 w-5" />
                  </div>
                  <div>
                    <div className="text-2xl font-bold text-foreground">{stat.value}</div>
                    <div className="text-xs text-muted-foreground">{stat.label}</div>
                    {stat.breakdown && (
                      <div className="mt-1.5 text-[11px] leading-relaxed text-muted-foreground break-words pr-2" title={stat.breakdown}>
                        {stat.breakdown}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="grid gap-6 lg:grid-cols-2">
          <section className="rounded-[28px] border border-border bg-card p-6 shadow-sm cozy-card">
            <div className="mb-6 flex items-center justify-between">
              <div>
                <h2 className="text-xl font-bold text-foreground">Recommended Tasks</h2>
                <p className="mt-1 text-sm text-muted-foreground">Strategic actions to accelerate your product.</p>
              </div>
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-400">
                <Sparkles className="h-5 w-5" />
              </div>
            </div>
            <div className="grid gap-4 sm:grid-cols-1">
              {recommendedTasks.map((task) => (
                <button
                  key={task.id}
                  onClick={() => handleTaskClick(task.id, task.prompt)}
                  className="group relative flex items-start gap-4 rounded-2xl border border-border bg-card p-4 text-left transition-all hover:border-primary/20 hover:bg-muted hover:shadow-sm"
                >
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-400 transition-colors group-hover:bg-emerald-500/20">
                    <Sparkles className="h-5 w-5" />
                  </div>
                  <div className="flex-1">
                    <div className="font-bold text-foreground group-hover:text-primary transition-colors">{task.title}</div>
                    <p className="mt-1 text-xs leading-relaxed text-muted-foreground line-clamp-2">{task.description}</p>
                  </div>
                  <ArrowRight className="mt-1 h-4 w-4 text-muted-foreground opacity-0 transition-all group-hover:opacity-100 group-hover:translate-x-1" />
                </button>
              ))}
            </div>
          </section>

          <div className="space-y-6">
            <section className="rounded-[28px] border border-border bg-card p-6 shadow-sm cozy-card">
              <div className="mb-6 flex items-center justify-between">
                <div>
                  <h2 className="text-xl font-bold text-foreground">Recent Files</h2>
                  <p className="mt-1 text-sm text-muted-foreground">Quick access to your latest workspace documents.</p>
                </div>
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-400">
                  <FileText className="h-5 w-5" />
                </div>
              </div>
              
              <div className="space-y-3">
                {documents.length > 0 ? (
                  documents.slice(0, 3).map((doc) => (
                    <button
                      key={doc.id}
                      onClick={() => onOpenFile?.(doc)}
                      className="group flex w-full items-center gap-4 rounded-2xl border border-border bg-card p-3 text-left transition-all hover:bg-muted"
                    >
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                        <FileText className="h-5 w-5" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="font-medium text-foreground truncate">{doc.name}</div>
                        <div className="text-[10px] text-muted-foreground uppercase tracking-wider">{doc.type}</div>
                      </div>
                      <ChevronRight className="h-4 w-4 text-muted-foreground transition-transform group-hover:translate-x-1" />
                    </button>
                  ))
                ) : (
                  <div className="flex flex-col items-center justify-center py-8 text-center">
                    <div className="mb-3 rounded-full bg-white/5 p-3">
                      <FileText className="h-6 w-6 text-muted-foreground" />
                    </div>
                    <p className="text-sm text-muted-foreground">No files added yet.</p>
                    <Button variant="link" onClick={() => onTabChange?.('products')} className="mt-1 h-auto p-0 text-emerald-400">
                      Add your first file
                    </Button>
                  </div>
                )}
              </div>
            </section>

            <section className="rounded-[28px] border border-border bg-card p-6 shadow-sm cozy-card">
              <div className="mb-6 flex items-center justify-between">
                <div>
                  <h2 className="text-xl font-bold text-foreground">Next best action</h2>
                  <p className="mt-1 text-sm text-muted-foreground">{nextAction}</p>
                </div>
                <Activity className="h-5 w-5 text-primary" />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <button onClick={() => onTabChange?.('artifacts')} className="group rounded-2xl border border-border bg-card p-4 text-left transition-all hover:bg-muted">
                  <Layers className="mb-3 h-5 w-5 text-primary" />
                  <div className="font-bold text-foreground">New Artifact</div>
                  <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">Create PRDs, roadmaps, or research docs.</p>
                </button>
                <button onClick={() => onTabChange?.('products')} className="group rounded-2xl border border-border bg-card p-4 text-left transition-all hover:bg-muted">
                  <FolderPlus className="mb-3 h-5 w-5 text-primary" />
                  <div className="font-bold text-foreground">Import Files</div>
                  <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">Add source material to your workspace.</p>
                </button>
              </div>
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}
