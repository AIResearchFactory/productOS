import React, { useState } from 'react';
import { 
    ChevronDown, RotateCcw, ClipboardList, Compass, 
    Eye, Users, Lightbulb, LayoutTemplate, MonitorPlay, Rocket, Swords, Newspaper 
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { GlobalSettings } from '@/api/types';
import { DEFAULT_TEMPLATES } from '@/lib/artifact-templates';

interface ArtifactSettingsProps {
    settings: GlobalSettings;
    setSettings: React.Dispatch<React.SetStateAction<GlobalSettings>>;
}

interface ArtifactTypeConfig {
    id: string;
    label: string;
    description: string;
    icon: any;
    color: string;
}

const ARTIFACT_TYPES: ArtifactTypeConfig[] = [
    { id: 'prd', label: 'PRD', description: 'Product Requirements Document', icon: ClipboardList, color: 'text-blue-600 bg-blue-50 dark:bg-blue-900/20 border-blue-100 dark:border-blue-800' },
    { id: 'roadmap', label: 'Roadmap', description: 'Strategic product roadmap', icon: Compass, color: 'text-violet-600 bg-violet-50 dark:bg-violet-900/20 border-violet-100 dark:border-violet-800' },
    { id: 'product_vision', label: 'Product Vision', description: 'Product vision and direction', icon: Eye, color: 'text-indigo-600 bg-indigo-50 dark:bg-indigo-900/20 border-indigo-100 dark:border-indigo-800' },
    { id: 'user_story', label: 'User Story', description: 'Agile user story template', icon: Users, color: 'text-emerald-600 bg-emerald-50 dark:bg-emerald-900/20 border-emerald-100 dark:border-emerald-800' },
    { id: 'insight', label: 'Product Insight', description: 'Research & data insights', icon: Lightbulb, color: 'text-amber-600 bg-amber-50 dark:bg-amber-900/20 border-amber-100 dark:border-amber-800' },
    { id: 'one_pager', label: 'One Pager', description: 'Executive summary / brief', icon: LayoutTemplate, color: 'text-cyan-600 bg-cyan-50 dark:bg-cyan-900/20 border-cyan-100 dark:border-cyan-800' },
    { id: 'presentation', label: 'Presentation', description: 'Presentation outline template', icon: MonitorPlay, color: 'text-rose-600 bg-rose-50 dark:bg-rose-900/20 border-rose-100 dark:border-rose-800' },
    { id: 'initiative', label: 'Initiative', description: 'Strategic initiative template', icon: Rocket, color: 'text-orange-600 bg-orange-50 dark:bg-orange-900/20 border-orange-100 dark:border-orange-800' },
    { id: 'competitive_research', label: 'Competitive Research', description: 'Competitive analysis', icon: Swords, color: 'text-teal-600 bg-teal-50 dark:bg-teal-900/20 border-teal-100 dark:border-teal-800' },
    { id: 'pr_faq', label: 'PR-FAQ', description: 'Amazon-style Press Release & FAQ', icon: ClipboardList, color: 'text-orange-600 bg-orange-50 dark:bg-orange-900/20 border-orange-100 dark:border-orange-800' },
    { id: 'blog', label: 'Blog', description: 'Product blog post & announcement', icon: Newspaper, color: 'text-pink-600 bg-pink-50 dark:bg-pink-900/20 border-pink-100 dark:border-pink-800' },
];

export const ArtifactSettings: React.FC<ArtifactSettingsProps> = ({ settings, setSettings }) => {
    const [expandedType, setExpandedType] = useState<string | null>(null);
    const [highlightedRow, setHighlightedRow] = useState<string | null>(null);

    const getTemplate = (type: string) => {
        return settings.artifactTemplates?.[type] ?? DEFAULT_TEMPLATES[type] ?? '';
    };

    const setTemplate = (type: string, value: string) => {
        setSettings(prev => ({
            ...prev,
            artifactTemplates: {
                ...prev.artifactTemplates,
                [type]: value
            }
        }));
    };

    const resetToDefault = (type: string) => {
        const defaultTemplate = DEFAULT_TEMPLATES[type] || '';
        setTemplate(type, defaultTemplate);
        setHighlightedRow(type);
        setTimeout(() => setHighlightedRow(null), 1500);
    };

    const hasCustomTemplate = (type: string) => {
        const current = settings.artifactTemplates?.[type];
        const def = DEFAULT_TEMPLATES[type] ?? '';
        return current !== undefined && current !== def;
    };

    return (
        <div className="space-y-6 animate-in fade-in duration-500">
            <div className="grid gap-2">
                {ARTIFACT_TYPES.map((artifactType) => {
                    const isExpanded = expandedType === artifactType.id;
                    const isCustom = hasCustomTemplate(artifactType.id);
                    const isHighlighted = highlightedRow === artifactType.id;

                    return (
                        <div
                            key={artifactType.id}
                            className={`rounded-xl border transition-all duration-300 overflow-hidden ${
                                isExpanded
                                    ? 'border-primary/30 shadow-sm dark:border-primary/20'
                                    : isHighlighted
                                    ? 'border-emerald-500/50 dark:border-emerald-500/30'
                                    : 'border-border hover:border-border/80'
                            } bg-card`}
                        >
                            {/* Header row */}
                            <button
                                onClick={() => setExpandedType(isExpanded ? null : artifactType.id)}
                                className="w-full flex items-center gap-4 px-5 py-4 cursor-pointer hover:bg-muted/50 transition-colors text-left"
                            >
                                {/* Icon block */}
                                <div className={`w-9 h-9 rounded-lg flex items-center justify-center text-base border shrink-0 ${artifactType.color}`}>
                                    {React.createElement(artifactType.icon, { className: "w-4 h-4" })}
                                </div>

                                {/* Title & description */}
                                <div className="flex-1 min-w-0">
                                    <div className="flex items-center gap-2">
                                        <span className="font-semibold text-sm text-foreground">{artifactType.label}</span>
                                        {isCustom && (
                                            <span className="text-[10px] px-1.5 py-0.5 bg-primary/10 text-primary rounded-full font-bold uppercase tracking-wider">
                                                Customized
                                            </span>
                                        )}
                                    </div>
                                    <p className="text-xs text-muted-foreground mt-0.5">{artifactType.description}</p>
                                </div>

                                {/* Preview snippet */}
                                {!isExpanded && (
                                    <span className="hidden md:block text-xs text-muted-foreground font-mono truncate max-w-[200px] italic">
                                        {getTemplate(artifactType.id).split('\n')[0] || 'No template'}
                                    </span>
                                )}

                                <ChevronDown className={`w-4 h-4 text-muted-foreground shrink-0 transition-transform duration-200 ${isExpanded ? 'rotate-180' : ''}`} />
                            </button>

                            {/* Editor */}
                            {isExpanded && (
                                <div className="border-t border-border">
                                    {/* Toolbar */}
                                    <div className="flex items-center justify-between px-5 py-2.5 bg-muted/30 border-b border-border">
                                        <span className="text-xs font-medium text-muted-foreground font-mono">Markdown Template</span>
                                        <Button
                                            variant="ghost"
                                            size="sm"
                                            className="h-7 text-xs gap-1.5 text-muted-foreground hover:text-foreground"
                                            onClick={() => resetToDefault(artifactType.id)}
                                        >
                                            <RotateCcw className="w-3 h-3" />
                                            Reset to Default
                                        </Button>
                                    </div>

                                    {/* Textarea */}
                                    <textarea
                                        value={getTemplate(artifactType.id)}
                                        onChange={(e) => setTemplate(artifactType.id, e.target.value)}
                                        className="w-full min-h-[320px] p-5 text-sm font-mono bg-background/50 border-none outline-none resize-y leading-relaxed text-foreground placeholder:text-muted-foreground"
                                        placeholder={`Enter markdown template for ${artifactType.label}...\n\nUse {{title}} to insert the artifact title.`}
                                        spellCheck={false}
                                    />

                                    {/* Footer hint */}
                                    <div className="px-5 py-2 border-t border-border bg-muted/20">
                                        <p className="text-[11px] text-muted-foreground italic">
                                            Use <code className="bg-muted px-1 rounded text-primary font-mono">{'{{title}}'}</code> as a placeholder for the artifact title. Global templates can be overridden per-product in Product Settings.
                                        </p>
                                    </div>
                                </div>
                            )}
                        </div>
                    );
                })}
            </div>
        </div>
    );
};
export default ArtifactSettings;

