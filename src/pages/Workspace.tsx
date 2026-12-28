import { useState, useEffect, useRef, type ChangeEvent } from 'react';
import TopBar from '../components/workspace/TopBar';
import Sidebar from '../components/workspace/Sidebar';
import MainPanel from '../components/workspace/MainPanel';
import Onboarding from './Onboarding';
import MenuBar from '../components/workspace/MenuBar';
import ResearchLog from '../components/workspace/ResearchLog';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';


import ImportSkillDialog from '../components/workspace/ImportSkillDialog';
import FileFormDialog from '../components/workspace/FileFormDialog';
import FindReplaceDialog, { FindOptions } from '../components/workspace/FindReplaceDialog';
import CreateArtifactDialog from '../components/workspace/CreateArtifactDialog';
import WorkflowResultDialog from '../components/workflow/WorkflowResultDialog';
import WorkflowProgressOverlay from '../components/workflow/WorkflowProgressOverlay';
import WorkflowBuilderDialog from '../components/workflow/WorkflowBuilderDialog';
import WorkflowOptimizerDialog from '../components/workflow/WorkflowOptimizerDialog';
import { useUpdateChecker } from '@/hooks/useUpdateChecker';
import { useFileWatcherEvents } from '@/hooks/useFileWatcherEvents';
import { useWorkflowExecution } from '@/hooks/useWorkflowExecution';
import { useKeyboardShortcuts } from '@/hooks/useKeyboardShortcuts';
import { useWorkspaceInit } from '@/hooks/useWorkspaceInit';
import { useSilentLearnerEvents } from '@/hooks/useSilentLearnerEvents';
import { appApi } from '@/api/app';
import { telemetryApi } from '@/api/server';
import { useToast } from '@/hooks/use-toast';
import { Bell, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ShutdownOverlay } from '@/components/workspace/ShutdownOverlay';
import DuplicateInstanceOverlay from '@/components/workspace/DuplicateInstanceOverlay';
import { usePWA } from '@/hooks/usePWA';
import { trackEvent } from '@/lib/telemetry';
import { instanceCoordinator, InstanceCoordinationState } from '@/lib/instanceCoordinator';
import { scrollToAnchor } from '@/lib/projectLinks';
import { getArtifactDirectory, getArtifactFilePath, normalizeFolderPath } from '@/lib/artifacts';



import type { Project, Skill, Workflow, Artifact, ArtifactType } from '@/api/app';

interface Document {
  id: string;
  name: string;
  type: string;
  content: string;
  confidence?: number;
}

interface WorkspaceProject extends Project {
  documents?: Document[];
  description?: string;
  created?: string;
}

// Welcome document that can be reopened
const welcomeDocument = {
  id: 'welcome',
  name: 'Welcome',
  type: 'welcome',
  content: ''
};

// Settings documents
const projectSettingsDocument = {
  id: 'project-settings',
  name: 'Product Settings',
  type: 'project-settings',
  content: ''
};

const globalSettingsDocument = {
  id: 'global-settings',
  name: 'App Settings',
  type: 'global-settings',
  content: ''
};

const getProductHomeDocument = (project: WorkspaceProject): Document => ({
  id: `product-home-${project.id}`,
  name: 'Product Home',
  type: 'product-home',
  content: ''
});

const runtimeListen = async (eventName: string, handler: (event: any) => void): Promise<() => void> => {
  return await appApi.listen(eventName, handler);
};




const runtimeOpen = async (options?: any): Promise<string | string[] | null> => {
  return await appApi.open(options);
};

const runtimeSave = async (options?: any): Promise<string | null> => {
  return await appApi.save(options);
};

export default function Workspace() {
  // Global hooks
  useSilentLearnerEvents();

  // Check if onboarding is complete - default to true to skip onboarding initially
  const [showOnboarding, setShowOnboarding] = useState(
    typeof window !== 'undefined' && localStorage.getItem('productOS_mock_onboarding') === 'true'
  );

  const [projects, setProjects] = useState<WorkspaceProject[]>([]);
  const [skills, setSkills] = useState<Skill[]>([]);
  const [workflows, setWorkflows] = useState<Workflow[]>([]);
  const [activeProject, setActiveProject] = useState<WorkspaceProject | null>(null);
  const [activeWorkflow, setActiveWorkflow] = useState<Workflow | null>(null);
  const [activeTab, setActiveTab] = useState('products');
  const [theme, setTheme] = useState('system');
  const resolvedTheme = theme === 'system'
    ? (typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
    : theme;
  const [sidebarWidth, setSidebarWidth] = useState(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('productOS_sidebar_width');
      if (saved) {
        const parsed = parseInt(saved, 10);
        if (!parsed || isNaN(parsed)) return 320;
        return parsed;
      }
    }
    return 320;
  });
  const [isResizingSidebar, setIsResizingSidebar] = useState(false);

  const handleSidebarResizeStart = (e: React.MouseEvent) => {
    e.preventDefault();
    setIsResizingSidebar(true);
  };

  useEffect(() => {
    if (!isResizingSidebar) return;

    const handleMouseMove = (e: MouseEvent) => {
      const maxWidth = Math.min(window.innerWidth * 0.5, 800);
      const newWidth = Math.max(200, Math.min(maxWidth, e.clientX));
      setSidebarWidth(newWidth);
      localStorage.setItem('productOS_sidebar_width', String(newWidth));
    };

    const handleMouseUp = () => {
      setIsResizingSidebar(false);
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);

    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [isResizingSidebar]);
  const [showFileDialog, setShowFileDialog] = useState(false);
  const [fileDialogPrefix, setFileDialogPrefix] = useState('');
  const [showFindDialog, setShowFindDialog] = useState(false);
  const [showFindInFilesDialog, setShowFindInFilesDialog] = useState(false);
  const [showReplaceInFilesDialog, setShowReplaceInFilesDialog] = useState(false);
  const [findMode, setFindMode] = useState<'find' | 'replace'>('find');
  const [pendingReplaceData, setPendingReplaceData] = useState<{searchText: string, replaceText: string, matches: any[], fileNames: string[]} | null>(null);
  const activeProjectRef = useRef<WorkspaceProject | null>(null);
  activeProjectRef.current = activeProject;
  const activeDocumentRef = useRef<Document | null>(null);
  const [pendingPathTransitions, setPendingPathTransitions] = useState<Array<{
    id: string;
    projectId: string;
    filePath?: string;
    folderPrefix?: string;
  }>>([]);
  const transitionSeqRef = useRef(0);
  const pendingArtifactImportTypeRef = useRef<ArtifactType>('roadmap');
  const artifactImportInputRef = useRef<HTMLInputElement>(null);
  const [showChat, setShowChat] = useState(false);
  const [showProductPanel, setShowProductPanel] = useState(false);
  const [updateAvailable, setUpdateAvailable] = useState(false);

  const [openDocuments, setOpenDocuments] = useState<Document[]>([]);
  const openDocumentsRef = useRef<Document[]>([]);
  openDocumentsRef.current = openDocuments;
  const [activeDocument, setActiveDocument] = useState<Document | null>(null);
  const [isShuttingDown, setIsShuttingDown] = useState(false);
  const [coordinationState, setCoordinationState] = useState<InstanceCoordinationState>(() => instanceCoordinator.getState());
  const { isInstallable, install } = usePWA();

  useEffect(() => {
    instanceCoordinator.init();
    const unsubscribe = instanceCoordinator.subscribe(setCoordinationState);
    return unsubscribe;
  }, []);

  useEffect(() => {
    const handleOpenDocumentEvent = (e: Event) => {
      const detail = (e as CustomEvent<{ fileName: string; hash?: string }>).detail;
      if (detail?.fileName && activeProjectRef.current) {
        const doc: Document = {
          id: detail.fileName,
          name: detail.fileName,
          type: detail.fileName.startsWith('chat-') ? 'chat' : 'document',
          content: ''
        };
        handleDocumentOpen(doc);
        if (detail.hash) {
          setTimeout(() => {
            scrollToAnchor(detail.hash!);
          }, 350);
        }
      }
    };
    window.addEventListener('productos:open-document', handleOpenDocumentEvent);
    return () => window.removeEventListener('productos:open-document', handleOpenDocumentEvent);
  }, []);

  // Keep refs in sync
  useEffect(() => { activeProjectRef.current = activeProject; }, [activeProject]);
  useEffect(() => { activeDocumentRef.current = activeDocument; }, [activeDocument]);
  const [artifacts, setArtifacts] = useState<Artifact[]>([]);
  const [artifactFolders, setArtifactFolders] = useState<string[]>([]);
  const [activeArtifactId, setActiveArtifactId] = useState<string | undefined>();
  const [isAgentRunning, setIsAgentRunning] = useState(false);
  const [isLoadingProjectFiles, setIsLoadingProjectFiles] = useState(false);
  const [isLoadingProjectArtifacts, setIsLoadingProjectArtifacts] = useState(false);
  const loadedProjectIdsRef = useRef<Set<string>>(new Set());
  const skillsRef = useRef<Skill[]>([]);

  useEffect(() => {
    skillsRef.current = skills;
  }, [skills]);

  useEffect(() => {
    if (!coordinationState.isPrimary) return;
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    const check = async () => {
      try {
        const status = await appApi.getAgentStatus(activeProject?.id);
        if (!cancelled && status?.isRunning) setIsAgentRunning(true);
      } catch (e) {}
    };
    check();

    runtimeListen('agent-status', (event: any) => {
      const payload = event?.payload;
      if (!payload) return;
      const currentId = activeProject?.id || 'default';
      if (payload.projectId && payload.projectId !== currentId && payload.projectId !== 'default') return;
      if (payload.status === 'running') {
        setIsAgentRunning(true);
      } else if (payload.status === 'idle') {
        setIsAgentRunning(false);
      }
    }).then(fn => {
      if (cancelled) {
        fn();
      } else {
        unlisten = fn;
      }
    });

    return () => {
      cancelled = true;
      if (unlisten) unlisten();
    };
  }, [activeProject?.id, coordinationState.isPrimary]);

  const isRestoredRef = useRef(false);

  // Reset isRestoredRef immediately when activeProject changes to prevent persistence running on stale/interim documents
  useEffect(() => {
    isRestoredRef.current = false;
  }, [activeProject?.id]);

  // Persist open documents and active document to localStorage
  useEffect(() => {
    if (!activeProject?.id || activeProject.id === 'new-project') return;
    if (!isRestoredRef.current) return;

    const docIds = openDocuments.map(d => d.id);
    localStorage.setItem(`productOS_open_documents_${activeProject.id}`, JSON.stringify(docIds));
    if (activeDocument) {
      localStorage.setItem(`productOS_active_document_${activeProject.id}`, activeDocument.id);
    } else {
      localStorage.removeItem(`productOS_active_document_${activeProject.id}`);
    }
  }, [openDocuments, activeDocument, activeProject?.id]);

  useEffect(() => {
    const projectId = activeProject?.id;
    if (!projectId || projectId === 'new-project') {
      setIsLoadingProjectFiles(false);
      setIsLoadingProjectArtifacts(false);
      return;
    }

    let cancelled = false;

    const loadActiveProjectState = async () => {
      setIsLoadingProjectFiles(!loadedProjectIdsRef.current.has(projectId));
      setIsLoadingProjectArtifacts(true);

      // Load skills independently in the background only if not loaded yet so project switching stays instant
      if (skillsRef.current.length === 0) {
        appApi.getAllSkills()
          .then((loadedSkills) => {
            if (!cancelled && loadedSkills.length > 0) {
              setSkills(loadedSkills);
            }
          })
          .catch((err) => {
            console.warn('Background skills refresh failed:', err);
          });
      }

      const filesPromise = appApi.getProjectFiles(projectId, 'mtime')
        .then((files) => {
          if (cancelled || activeProjectRef.current?.id !== projectId) return [];
          const docs: Document[] = files.map((fileName: string) => ({
            id: fileName,
            name: fileName,
            type: fileName.startsWith('chat-') ? 'chat' : 'document',
            content: '',
          }));
          loadedProjectIdsRef.current.add(projectId);
          setProjects(prev => prev.map((p: WorkspaceProject) => p.id === projectId ? { ...p, documents: docs } : p));
          setActiveProject(prev => prev?.id === projectId ? { ...prev, documents: docs } : prev);
          setIsLoadingProjectFiles(false);
          return docs;
        });

      const workflowsPromise = appApi.getProjectWorkflows(projectId)
        .then((projectWorkflows) => {
          if (!cancelled && activeProjectRef.current?.id === projectId) {
            setWorkflows(projectWorkflows);
          }
          return projectWorkflows;
        })
        .catch((err) => {
          console.error('Failed to load workflows:', err);
          if (!cancelled && activeProjectRef.current?.id === projectId) {
            setWorkflows([]);
          }
          return [] as Workflow[];
        });

      const artifactsPromise = appApi.listArtifacts(projectId)
        .then((projectArtifacts) => {
          if (!cancelled && activeProjectRef.current?.id === projectId) {
            setArtifacts(projectArtifacts);
          }
          return projectArtifacts;
        })
        .catch((err) => {
          console.error('Failed to load artifacts:', err);
          if (!cancelled && activeProjectRef.current?.id === projectId) {
            setArtifacts([]);
          }
          return [] as Artifact[];
        })
        .finally(() => {
          if (!cancelled && activeProjectRef.current?.id === projectId) {
            setIsLoadingProjectArtifacts(false);
          }
        });

      const artifactFoldersPromise = appApi.listArtifactFolders(projectId)
        .then((folders) => {
          if (!cancelled && activeProjectRef.current?.id === projectId) {
            setArtifactFolders(folders);
          }
          return folders;
        })
        .catch((err) => {
          console.error('Failed to load artifact folders:', err);
          if (!cancelled && activeProjectRef.current?.id === projectId) {
            setArtifactFolders([]);
          }
          return [] as string[];
        });

      try {
        const [filesRes, artifactsRes] = await Promise.allSettled([filesPromise, artifactsPromise, workflowsPromise, artifactFoldersPromise]);

        if (cancelled || activeProjectRef.current?.id !== projectId) return;

        const docs = filesRes.status === 'fulfilled' ? filesRes.value : (activeProjectRef.current?.documents || []);
        const projectArtifacts = artifactsRes.status === 'fulfilled' ? artifactsRes.value : [];
        const availableSkills = skillsRef.current;

        // Restore open documents and active document from localStorage
        const savedOpenDocIds = localStorage.getItem(`productOS_open_documents_${projectId}`);
        const savedActiveDocId = localStorage.getItem(`productOS_active_document_${projectId}`);
        
        let restoredDocs: Document[] = [];
        if (savedOpenDocIds) {
          try {
            const parsedIds: string[] = JSON.parse(savedOpenDocIds);
            const homeDoc = getProductHomeDocument(activeProjectRef.current as WorkspaceProject);
            restoredDocs = parsedIds
              .map(id => {
                if (id === 'welcome') return welcomeDocument;
                if (id === 'project-settings') return projectSettingsDocument;
                if (id === 'global-settings') return globalSettingsDocument;
                if (id.startsWith('product-home-')) return homeDoc;
                
                if (id.startsWith('skill-')) {
                  const skillId = id.replace('skill-', '');
                  const foundSkill = availableSkills.find(s => s.id === skillId);
                  if (foundSkill) {
                    return {
                      id: `skill-${foundSkill.id}`,
                      name: foundSkill.name,
                      type: 'skill',
                      content: JSON.stringify(foundSkill)
                    };
                  }
                  return null;
                }

                const foundDoc = docs.find(d => d.id === id);
                if (foundDoc) return foundDoc;
                
                const matchingArt = projectArtifacts.find(a => {
                  const artFileName = getArtifactFilePath(a);
                  return artFileName === id || a.id === id;
                });
                if (matchingArt) {
                  const artFileName = getArtifactFilePath(matchingArt);
                  return {
                    id: artFileName,
                    name: artFileName,
                    type: 'document',
                    content: matchingArt.content,
                    confidence: matchingArt.confidence,
                  };
                }
                return null;
              })
              .filter((d): d is Document => d !== null);
          } catch (e) {
            console.error('Failed to parse saved open documents:', e);
          }
        }

        if (restoredDocs.length === 0) {
          const homeDoc = getProductHomeDocument(activeProjectRef.current as WorkspaceProject);
          restoredDocs = [homeDoc];
        }

        const currentDoc = activeDocumentRef.current;
        const preserveSettingsDoc =
          currentDoc?.type === 'global-settings' || currentDoc?.type === 'project-settings';
        if (preserveSettingsDoc && currentDoc) {
          setOpenDocuments(
            restoredDocs.some(d => d.id === currentDoc.id)
              ? restoredDocs
              : [...restoredDocs, currentDoc]
          );
        } else {
          setOpenDocuments(restoredDocs);

          let restoredActiveDoc: Document | null = null;
          if (savedActiveDocId) {
            restoredActiveDoc = restoredDocs.find(d => d.id === savedActiveDocId) || null;
          }
          if (!restoredActiveDoc && restoredDocs.length > 0) {
            restoredActiveDoc = restoredDocs[0];
          }
          setActiveDocument(restoredActiveDoc);
        }
        isRestoredRef.current = true;
      } catch (error) {
        if (!cancelled && activeProjectRef.current?.id === projectId) {
          console.error('Failed to refresh active project state:', error);
        }
      } finally {
        if (!cancelled && activeProjectRef.current?.id === projectId) {
          setIsLoadingProjectFiles(false);
          setIsLoadingProjectArtifacts(false);
        }
      }
    };

    isRestoredRef.current = false;
    loadActiveProjectState();

    return () => {
      cancelled = true;
    };
  }, [activeProject?.id]);


  useEffect(() => {
    if (typeof window === 'undefined') return;
    (window as any).__PRODUCTOS_SET_VIEW_MODE__ = (mode: string) => {
      if (mode === 'settings') {
        setOpenDocuments([globalSettingsDocument]);
        setActiveDocument(globalSettingsDocument);
      }
      if (mode === 'welcome') {
        setOpenDocuments([welcomeDocument]);
        setActiveDocument(welcomeDocument);
      }
    };

    return () => {
      try {
        delete (window as any).__PRODUCTOS_SET_VIEW_MODE__;
      } catch {
        // ignore cleanup issues
      }
    };
  }, []);
  const [isSidebarOpen, setIsSidebarOpen] = useState(true);
  const { updateAvailable: checkerUpdateAvailable, checkAppForUpdates, enforceUpdatePolicy } = useUpdateChecker();
  const { 
    isRunning: isWorkflowRunning, 
    progress: workflowProgress, 
    result: workflowResult, 
    showResult: showWorkflowResult, 
    setShowResult: setShowWorkflowResult, 
    lastWorkflowName, 
    handleRunWorkflow: runWorkflowCommand 
  } = useWorkflowExecution({ toast: useToast().toast });
  
  const [showImportSkillDialog, setShowImportSkillDialog] = useState(false);
  const [showCreateArtifactDialog, setShowCreateArtifactDialog] = useState(false);
  const [selectedArtifactTypeToCreate, setSelectedArtifactTypeToCreate] = useState<ArtifactType>('roadmap');
  const [selectedArtifactSubfolderToCreate, setSelectedArtifactSubfolderToCreate] = useState<string>('');
  const [recentlyChangedFiles, setRecentlyChangedFiles] = useState<Set<string>>(new Set());
  const [globalSettings, setGlobalSettings] = useState<any>(null);
  const [showWorkflowBuilder, setShowWorkflowBuilder] = useState(false);

  useEffect(() => {
    if (globalSettings?.telemetry?.enabled !== undefined) {
      localStorage.setItem('productos_telemetry_enabled', String(globalSettings.telemetry.enabled));
    }
  }, [globalSettings?.telemetry?.enabled]);
  const [showWorkflowOptimizer, setShowWorkflowOptimizer] = useState(false);
  const [workflowBuilderMode, setWorkflowBuilderMode] = useState<'create' | 'edit'>('create');
  const [builderWorkflow, setBuilderWorkflow] = useState<Workflow | null>(null);
  const [openScheduleNonce, setOpenScheduleNonce] = useState(0);
  const [showResearchLog, setShowResearchLog] = useState(false);
  const { toast } = useToast();

  const highlightNewFiles = (projectId: string, files: string[], oldFiles: string[]) => {
    const newFiles = files.filter(f => !oldFiles.includes(f));
    if (newFiles.length > 0) {
      setRecentlyChangedFiles(prev => {
        const next = new Set(prev);
        newFiles.forEach(f => next.add(`${projectId}:${f}`));
        return next;
      });
      // Clear highlight after 10 seconds
      setTimeout(() => {
        setRecentlyChangedFiles(prev => {
          const next = new Set(prev);
          newFiles.forEach(f => next.delete(`${projectId}:${f}`));
          return next;
        });
      }, 10000);
    }
  };

  useEffect(() => {
    if (checkerUpdateAvailable) {
      setUpdateAvailable(true);
    }
  }, [checkerUpdateAvailable]);

  // Auto-collapse sidebar on smaller screens (transitioning below 1024px)
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const mediaQuery = window.matchMedia('(min-width: 1024px)');
    
    const handleMediaChange = (e: MediaQueryListEvent | MediaQueryList) => {
      setIsSidebarOpen(e.matches);
    };

    // Set initial state based on current viewport query match
    setIsSidebarOpen(mediaQuery.matches);

    // Listen for changes
    if (mediaQuery.addEventListener) {
      mediaQuery.addEventListener('change', handleMediaChange);
      return () => mediaQuery.removeEventListener('change', handleMediaChange);
    } else {
      // Fallback for older browsers
      mediaQuery.addListener(handleMediaChange);
      return () => mediaQuery.removeListener(handleMediaChange);
    }
  }, []);

  // Startup init, update policy, and background refresh are owned by useWorkspaceInit.

  useEffect(() => {
    const root = window.document.documentElement;
    const applyTheme = (currentTheme: string) => {
      root.classList.remove('light', 'dark');
      if (currentTheme === 'system') {
        const systemTheme = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
        root.classList.add(systemTheme);
      } else {
        root.classList.add(currentTheme);
      }
    };

    applyTheme(theme);

    if (theme === 'system') {
      const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
      const listener = (e: MediaQueryListEvent) => {
        root.classList.remove('light', 'dark');
        root.classList.add(e.matches ? 'dark' : 'light');
      };
      mediaQuery.addEventListener('change', listener);
      return () => mediaQuery.removeEventListener('change', listener);
    }
  }, [theme]);

  // Synchronize theme state across tabs/settings pages
  useEffect(() => {
    const handleThemeChange = (e: Event) => {
      const customEvent = e as CustomEvent<{ theme: string; origin?: string }>;
      if (customEvent.detail && customEvent.detail.theme && customEvent.detail.origin !== 'workspace') {
        setTheme(customEvent.detail.theme);
      }
    };
    window.addEventListener('productos:theme-changed', handleThemeChange);
    return () => window.removeEventListener('productos:theme-changed', handleThemeChange);
  }, []);

  // Track active view changes and emit view.changed
  useEffect(() => {
    let currentView = 'products'; // fallback/default

    if (activeDocument) {
      if (activeDocument.id === 'welcome') {
        currentView = 'welcome';
      } else if (activeDocument.id === 'project-settings') {
        currentView = 'project-settings';
      } else if (activeDocument.id === 'global-settings') {
        currentView = 'global-settings';
      } else if (activeDocument.type === 'product-home') {
        currentView = 'product-home';
      } else if (activeDocument.type === 'skill') {
        currentView = 'skill-editor';
      } else {
        currentView = 'editor';
      }
    } else if (activeWorkflow) {
      currentView = 'workflow-canvas';
    } else {
      currentView = activeTab;
    }

    telemetryApi.track('view.changed', { view: currentView });
  }, [activeTab, activeDocument, activeWorkflow]);

  // Track chat opening and closing state
  const prevShowChatRef = useRef<boolean>(showChat);
  useEffect(() => {
    if (prevShowChatRef.current !== showChat) {
      if (showChat) {
        telemetryApi.track('chat.opened');
      } else {
        telemetryApi.track('chat.closed');
      }
      prevShowChatRef.current = showChat;
    }
  }, [showChat]);

  const handleOnboardingComplete = () => {
    setShowOnboarding(false);
    // Open welcome page after onboarding
    setOpenDocuments([welcomeDocument]);
    setActiveDocument(welcomeDocument);
  };

  const handleProjectSelect = async (project: WorkspaceProject) => {
    activeProjectRef.current = project;
    setShowProductPanel(false);
    setActiveProject(project);
    setActiveWorkflow(null);
    setArtifactFolders([]);

    // Always open product home immediately when switching products to ensure a clear context.
    const productHomeDocument = getProductHomeDocument(project);
    setOpenDocuments([productHomeDocument]);
    setActiveDocument(productHomeDocument);

    try {
      await appApi.patchGlobalSettings({ lastProjectId: project.id });
      console.log('Saved last project ID:', project.id);
    } catch (error) {
      console.error('Failed to save last project ID:', error);
    }
  };

  const handleArtifactsRefresh = async (targetProjectId?: string) => {
    const projectId = targetProjectId || activeProjectRef.current?.id;
    if (!projectId) return;
    try {
      const [projectArtifacts, folders] = await Promise.all([
        appApi.listArtifacts(projectId),
        appApi.listArtifactFolders(projectId).catch(() => [] as string[]),
      ]);
      if (activeProjectRef.current?.id !== projectId) return;
      setArtifacts(projectArtifacts);
      setArtifactFolders(folders);

      const getConfidence = (docId: string) => {
        const matchingArt = projectArtifacts.find(a => {
          const artFileName = getArtifactFilePath(a);
          return artFileName === docId || a.id === docId;
        });
        return matchingArt?.confidence;
      };

      setActiveDocument(prev => {
        if (!prev) return prev;
        const confidence = getConfidence(prev.id);
        return confidence !== undefined && confidence !== (prev as any).confidence
          ? { ...prev, confidence }
          : prev;
      });
      setOpenDocuments(prev => prev.map(d => {
        const confidence = getConfidence(d.id);
        return confidence !== undefined && confidence !== (d as any).confidence
          ? { ...d, confidence }
          : d;
      }));
    } catch (error) {
      console.error('Failed to refresh artifacts:', error);
    }
  };

  const beginEditorPathTransition = (target: { projectId: string; filePath?: string; folderPrefix?: string }) => {
    const lockId = `transition-${++transitionSeqRef.current}`;
    window.dispatchEvent(new CustomEvent('productos:editor-transition-lock', {
      detail: { lockId, locked: true, ...target }
    }));
    setPendingPathTransitions(prev => [...prev, { id: lockId, ...target }]);
    return lockId;
  };

  const endEditorPathTransition = (lockId: string) => {
    window.dispatchEvent(new CustomEvent('productos:editor-transition-lock', {
      detail: { lockId, locked: false }
    }));
    setPendingPathTransitions(prev => prev.filter(item => item.id !== lockId));
  };

  const flushOpenEditor = async (target: { projectId?: string; filePath?: string; folderPrefix?: string }) => {
    const promises: Promise<unknown>[] = [];
    window.dispatchEvent(new CustomEvent('productos:flush-active-editor', {
      detail: { ...target, promises }
    }));
    if (promises.length > 0) {
      await Promise.all(promises);
    }
  };

  const suppressEditorUnmountFlush = (target: { projectId?: string; filePath?: string; folderPrefix?: string }) => {
    window.dispatchEvent(new CustomEvent('productos:suppress-editor-flush', {
      detail: target
    }));
  };

  const isActiveDocTransitioning = Boolean(
    activeProject &&
    activeDocument &&
    pendingPathTransitions.some(t =>
      t.projectId === activeProject.id && (
        (t.filePath && t.filePath === activeDocument.id) ||
        (t.folderPrefix && activeDocument.id.startsWith(t.folderPrefix))
      )
    )
  );

  const handleMoveArtifact = async (artifact: Artifact, targetSubfolder: string) => {
    const originatingProjectId = artifact.projectId;
    const oldPath = getArtifactFilePath(artifact);
    const lockId = beginEditorPathTransition({ projectId: originatingProjectId, filePath: oldPath });
    try {
      await flushOpenEditor({ projectId: originatingProjectId, filePath: oldPath });
      const moved = await appApi.moveArtifact(originatingProjectId, artifact.id, targetSubfolder);
      const newPath = getArtifactFilePath(moved);
      if (activeProjectRef.current?.id === originatingProjectId) {
        suppressEditorUnmountFlush({ projectId: originatingProjectId, filePath: oldPath });

        setOpenDocuments(prev => prev.map(doc =>
          (doc.id === oldPath || doc.id === artifact.id)
            ? { ...doc, id: newPath, name: newPath }
            : doc
        ));
        setActiveDocument(prev =>
          prev && (prev.id === oldPath || prev.id === artifact.id)
            ? { ...prev, id: newPath, name: newPath }
            : prev
        );
        setActiveArtifactId(prev =>
          (prev === artifact.id || prev === oldPath) ? moved.id : prev
        );

        await handleArtifactsRefresh(originatingProjectId);
        window.dispatchEvent(new CustomEvent('productos:project-files-changed', { detail: { projectId: originatingProjectId } }));
      }
      toast({
        title: 'Artifact Moved',
        description: targetSubfolder ? `Moved "${moved.title}" to ${targetSubfolder}` : `Moved "${moved.title}" to category root`,
      });
    } catch (error) {
      toast({
        title: 'Move Failed',
        description: error instanceof Error ? error.message : String(error),
        variant: 'destructive',
      });
      throw error;
    } finally {
      endEditorPathTransition(lockId);
    }
  };

  const handleRenameArtifactFolder = async (oldPath: string, newPath: string) => {
    const originatingProjectId = activeProjectRef.current?.id;
    if (!originatingProjectId) return;
    const oldNorm = normalizeFolderPath(oldPath);
    const newNorm = normalizeFolderPath(newPath);
    const lockId = beginEditorPathTransition({ projectId: originatingProjectId, folderPrefix: `${oldNorm}/` });
    try {
      await flushOpenEditor({ projectId: originatingProjectId, folderPrefix: `${oldNorm}/` });
      const renameResult = await appApi.renameFolder(originatingProjectId, oldNorm, newNorm);
      const canonicalNewPath = (renameResult && typeof renameResult === 'object' && 'new_path' in renameResult && renameResult.new_path)
        ? normalizeFolderPath(renameResult.new_path)
        : newNorm;
      if (activeProjectRef.current?.id === originatingProjectId) {
        suppressEditorUnmountFlush({ projectId: originatingProjectId, folderPrefix: `${oldNorm}/` });
        const rewritePath = (p: string) =>
          p.startsWith(`${oldNorm}/`) ? `${canonicalNewPath}${p.slice(oldNorm.length)}` : p;

        setOpenDocuments(prev => prev.map(doc =>
          doc.id.startsWith(`${oldNorm}/`)
            ? { ...doc, id: rewritePath(doc.id), name: rewritePath(doc.name) }
            : doc
        ));
        setActiveDocument(prev =>
          prev && prev.id.startsWith(`${oldNorm}/`)
            ? { ...prev, id: rewritePath(prev.id), name: rewritePath(prev.name) }
            : prev
        );
        setActiveArtifactId(prev =>
          prev && prev.startsWith(`${oldNorm}/`) ? rewritePath(prev) : prev
        );

        await handleArtifactsRefresh(originatingProjectId);
        window.dispatchEvent(new CustomEvent('productos:project-files-changed', { detail: { projectId: originatingProjectId } }));
      }
      toast({ title: 'Folder Renamed', description: `Renamed folder to "${canonicalNewPath}"` });
    } catch (error) {
      toast({
        title: 'Rename Failed',
        description: error instanceof Error ? error.message : String(error),
        variant: 'destructive',
      });
      throw error;
    } finally {
      endEditorPathTransition(lockId);
    }
  };

  const handleDeleteArtifactFolder = async (folderPath: string) => {
    const originatingProject = activeProjectRef.current;
    if (!originatingProject) return;
    const originatingProjectId = originatingProject.id;
    const folderNorm = normalizeFolderPath(folderPath);
    const lockId = beginEditorPathTransition({ projectId: originatingProjectId, folderPrefix: `${folderNorm}/` });
    try {
      await flushOpenEditor({ projectId: originatingProjectId, folderPrefix: `${folderNorm}/` });
      await appApi.deleteFolder(originatingProjectId, folderNorm);
      if (activeProjectRef.current?.id === originatingProjectId) {
        suppressEditorUnmountFlush({ projectId: originatingProjectId, folderPrefix: `${folderNorm}/` });
        const homeDoc = getProductHomeDocument(originatingProject);
        let fallbackDoc: Document = homeDoc;
        setOpenDocuments(prev => {
          const remainingDocs = prev.filter(doc => !doc.id.startsWith(`${folderNorm}/`));
          fallbackDoc = remainingDocs[remainingDocs.length - 1] || homeDoc;
          return remainingDocs.length === 0 ? [homeDoc] : remainingDocs;
        });
        setActiveDocument(prev => (prev?.id.startsWith(`${folderNorm}/`) ? fallbackDoc : prev));
        setActiveArtifactId(prev => (prev?.startsWith(`${folderNorm}/`) ? undefined : prev));

        await handleArtifactsRefresh(originatingProjectId);
        window.dispatchEvent(new CustomEvent('productos:project-files-changed', { detail: { projectId: originatingProjectId } }));
      }
      toast({ title: 'Folder Deleted', description: `Deleted folder "${folderNorm}"` });
    } catch (error) {
      toast({
        title: 'Delete Failed',
        description: error instanceof Error ? error.message : String(error),
        variant: 'destructive',
      });
    } finally {
      endEditorPathTransition(lockId);
    }
  };

  const handleWorkflowSelect = (workflow: Workflow) => {
    setActiveWorkflow(workflow);
    // Switch to workflow tab if not already there (optional, but good UX)
    setActiveDocument(null); // Clear active document to show workflow canvas
  };

  const handleNewWorkflow = async () => {
    setWorkflowBuilderMode('create');
    setBuilderWorkflow(null);
    setShowWorkflowBuilder(true);
    setActiveTab('workflows');
  };

  const handleEditWorkflowDetails = (workflow: Workflow) => {
    setWorkflowBuilderMode('edit');
    setBuilderWorkflow(workflow);
    setShowWorkflowBuilder(true);
  };

  const handleQuickScheduleWorkflow = (workflow: Workflow) => {
    setActiveWorkflow(workflow);
    setActiveDocument(null);
    setActiveTab('workflows');
    setOpenScheduleNonce((n) => n + 1);
  };

  const handleWorkflowBuilderSubmit = async (payload: {
    name: string;
    description: string;
    projectId: string;
    schedule: any | null;
    notify_on_completion: boolean;
  }) => {
    const now = new Date().toISOString();

    if (workflowBuilderMode === 'create') {
      const id = payload.name
        .toLowerCase()
        .replace(/ /g, '-')
        .replace(/[^a-z0-9-_]/g, '');

      const createdWorkflow: Workflow = {
        id,
        project_id: payload.projectId,
        name: payload.name,
        description: payload.description,
        steps: [{
          id: `step_${Date.now()}`,
          name: 'Step 1',
          step_type: 'agent' as any,
          config: { parameters: {} } as any,
          depends_on: []
        }],
        version: '1.0.0',
        created: now,
        updated: now,
        notify_on_completion: payload.notify_on_completion,
      };

      await appApi.saveWorkflow(createdWorkflow);

      if (payload.schedule) {
        await appApi.setWorkflowSchedule(createdWorkflow.project_id, createdWorkflow.id, payload.schedule);
      }

      const updated = await appApi.getProjectWorkflows(createdWorkflow.project_id);
      setWorkflows(updated);
      const created = updated.find((w: Workflow) => w.id === createdWorkflow.id) || createdWorkflow;
      setActiveWorkflow(created);
      setActiveDocument(null);
      setShowWorkflowBuilder(false);
      toast({ title: 'Workflow created', description: `${created.name} is ready` });
      return;
    }

    if (!builderWorkflow) return;

    const updatedWorkflow: Workflow = {
      ...builderWorkflow,
      name: payload.name,
      description: payload.description,
      project_id: payload.projectId,
      updated: now,
      notify_on_completion: payload.notify_on_completion,
    };

    await appApi.saveWorkflow(updatedWorkflow);

    if (payload.schedule) {
      await appApi.setWorkflowSchedule(updatedWorkflow.project_id, updatedWorkflow.id, payload.schedule);
    } else {
      await appApi.clearWorkflowSchedule(updatedWorkflow.project_id, updatedWorkflow.id);
    }

    const refreshed = await appApi.getProjectWorkflows(updatedWorkflow.project_id);
    setWorkflows(refreshed);
    const active = refreshed.find((w: Workflow) => w.id === updatedWorkflow.id) || updatedWorkflow;
    setActiveWorkflow(active);
    setShowWorkflowBuilder(false);
    toast({ title: 'Workflow updated', description: `${active.name} details saved` });
  };

  const handleSaveWorkflow = async (workflow: Workflow) => {
    try {
      console.log('Saving workflow:', JSON.stringify(workflow, null, 2));
      if (workflow.id.startsWith('draft-')) {
        if (!workflow.project_id) {
          console.error('Save failed: No project ID');
          toast({ title: 'Error', description: 'Please select a project for the workflow', variant: 'destructive' });
          return;
        }
        if (!workflow.name) {
          console.error('Save failed: No name');
          toast({ title: 'Error', description: 'Please name your workflow', variant: 'destructive' });
          return;
        }

        // Generate slug-based ID similar to backend logic
        const id = workflow.name
          .toLowerCase()
          .replace(/ /g, '-')
          .replace(/[^a-z0-9-_]/g, '');

        const now = new Date().toISOString();

        const newWorkflow: Workflow = {
          ...workflow,
          id,
          steps: workflow.steps, // Preserve steps!
          created: now,
          updated: now,
          status: 'Saved'
        };

        // Bypass createWorkflow because it fails validation on empty steps
        // Use upsert behavior of saveWorkflow instead
        await appApi.saveWorkflow(newWorkflow);

        setWorkflows([...workflows, newWorkflow]);
        setActiveWorkflow(newWorkflow);
      } else {
        const savedWorkflow = { ...workflow, status: 'Saved', updated: new Date().toISOString() };
        await appApi.saveWorkflow(savedWorkflow);
        setWorkflows(workflows.map(w => w.id === workflow.id ? savedWorkflow : w));
        setActiveWorkflow(savedWorkflow);
      }
      console.log('Workflow saved successfully');
      toast({ title: 'Success', description: 'Workflow saved' });
    } catch (error) {
      console.error('Failed to save workflow. Error details:', error);
      toast({
        title: 'Error',
        description: error instanceof Error ? error.message : String(error),
        variant: 'destructive'
      });
    }
  };

  const handleRunWorkflow = async (workflow: Workflow, parameters?: Record<string, string>) => {
    try {
      if (!activeProject) return;
      await runWorkflowCommand(activeProject.id, workflow, parameters);
    } catch (error) {
      console.error('Failed to start workflow:', error);
      toast({
        title: 'Error',
        description: error instanceof Error ? error.message : String(error),
        variant: 'destructive'
      });
    }
  };

  const handleDeleteWorkflow = async (workflow: Workflow) => {
    try {
      await appApi.deleteWorkflow(workflow.project_id, workflow.id);

      setWorkflows(prev => prev.filter(w => w.id !== workflow.id));

      if (activeWorkflow?.id === workflow.id) {
        setActiveWorkflow(null);
      }

      toast({
        title: 'Workflow Deleted',
        description: `Workflow "${workflow.name}" has been deleted.`
      });
    } catch (error) {
      console.error('Failed to delete workflow:', error);
      toast({
        title: 'Error',
        description: error instanceof Error ? error.message : String(error),
        variant: 'destructive'
      });
    }
  };


  const handleDeleteSkill = async (skill: Skill) => {
    try {
      await appApi.deleteSkill(skill.id);
      setSkills(prev => prev.filter(s => s.id !== skill.id));
      
      // Close the skill document if it's open
      const skillDocId = `skill-${skill.id}`;
      if (openDocuments.some(d => d.id === skillDocId)) {
        handleDocumentClose(skillDocId);
      }
      
      toast({
        title: 'Skill Deleted',
        description: `Skill "${skill.name}" has been deleted.`
      });
    } catch (error) {
      console.error('Failed to delete skill:', error);
      toast({
        title: 'Error',
        description: error instanceof Error ? error.message : String(error),
        variant: 'destructive'
      });
    }
  };

  const handleDocumentOpen = (doc: Document) => {
    const isUserDocument = ['document', 'chat', 'skill', 'artifact'].includes(doc.type);
    if (isUserDocument) {
      telemetryApi.track('file.opened');
    }

    setOpenDocuments(prev => {
      const existing = prev.find((d: Document) => d.id === doc.id);
      if (!existing) {
        return [...prev, doc];
      }
      // If doc exists but content/section differs, update it in openDocuments
      if (existing.content !== doc.content) {
        return prev.map((d: Document) => d.id === doc.id ? doc : d);
      }
      return prev;
    });
    setActiveDocument(doc);
    setActiveWorkflow(null); // Clear active workflow when opening a document
  };

  const handleDocumentClose = (docId: string) => {
    const docToClose = openDocumentsRef.current.find(d => d.id === docId);
    const isUserDocument = docToClose && ['document', 'chat', 'skill', 'artifact'].includes(docToClose.type);
    if (isUserDocument) {
      telemetryApi.track('file.closed');
    }

    let nextFallback: Document | null = null;
    setOpenDocuments(prev => {
      const remaining = prev.filter(d => d.id !== docId);
      openDocumentsRef.current = remaining;
      nextFallback = remaining.length > 0 ? remaining[remaining.length - 1] : null;
      return remaining;
    });
    setActiveDocument(prev => {
      if (prev?.id !== docId) return prev;
      if (nextFallback !== null) return nextFallback;
      const remaining = openDocumentsRef.current.filter(d => d.id !== docId);
      return remaining.length > 0 ? remaining[remaining.length - 1] : null;
    });
  };

  const handleNewProject = () => {
    setActiveProject({ id: 'new-project', name: 'New Product', goal: '', description: '', created_at: '', skills: [], documents: [] });
    handleDocumentOpen(projectSettingsDocument);
  };

  const handleProjectCreated = (project: Project) => {
    const adaptedProject: WorkspaceProject = {
      ...project,
      description: project.goal,
      created: new Date().toISOString().split('T')[0],
      documents: []
    };
    setProjects(prev => {
      if (prev.some(p => p.id === adaptedProject.id)) return prev;
      return [...prev, adaptedProject];
    });
    handleProjectSelect(adaptedProject);

    // Update the project-settings document name
    setOpenDocuments(prev => prev.map(doc => {
      if (doc.type === 'project-settings') {
        return {
          ...doc,
          name: project.name
        };
      }
      return doc;
    }));
  };

  const handleProjectUpdated = (projectData: any) => {
    setProjects(prev => prev.map((p: WorkspaceProject) => p.id === projectData.id ? { ...p, name: projectData.name, description: projectData.description } : p));
    if (activeProject?.id === projectData.id) {
      setActiveProject(prev => prev ? { ...prev, name: projectData.name, description: projectData.description } : null);
    }
  };
  const handleNewSkill = () => {
    const now = new Date().toISOString();
    const draftSkill: Skill = {
      id: 'draft-' + Date.now(),
      name: 'New Skill',
      description: '',
      prompt_template: '',
      capabilities: [],
      parameters: [],
      examples: [],
      version: '1.0.0',
      created: now,
      updated: now
    };
    handleSkillSelect(draftSkill);
  };

  const handleSkillSelect = (skill: Skill) => {
    // Open skill as a document
    const skillDoc: Document = {
      id: `skill-${skill.id}`,
      name: skill.name,
      type: 'skill',
      content: JSON.stringify(skill) // Pass skill data via content
    };
    handleDocumentOpen(skillDoc);
  };
  
  const handleSendPrompt = async (prompt: string, reset: boolean = false) => {
    try {
      setShowChat(true);
      if (reset) {
        window.dispatchEvent(new CustomEvent('productos:chat-send-prompt', { detail: { prompt, reset: true } }));
      } else {
        window.dispatchEvent(new CustomEvent('productos:chat-prefill-prompt', { detail: { prompt } }));
      }
    } catch (error) {
      console.error('Failed to send prompt:', error);
    }
  };

  const handleCreatePresentationFromFile = async (projectId: string, doc: { id: string; name: string }) => {
    telemetryApi.track('ui.button_clicked', { buttonId: 'create_presentation_from_file', location: 'file_context_menu' });
    try {
      const [fileContent, settings] = await Promise.all([
        appApi.readMarkdownFile(projectId, doc.id),
        appApi.getProjectSettings(projectId)
      ]);
      const brandSection = settings?.brand_settings
        ? `Brand Rules:\n${settings.brand_settings}`
        : 'Brand Rules:\nNo brand rules defined. Use the default Neutral Corporate theme (Primary: #2C3E50, Accent: #2980B9, Font: Arial).';
      
      const prompt = `Please generate a professional PowerPoint presentation based on the provided content using the PPTX Pitch Architect skill.`;
      
      await appApi.emit('chat:send-user-message', { 
        content: prompt,
        reset: true, // Start a fresh chat
        skillId: 'pptx-pitch-architect',
        skillParams: {
          presentation_topic: doc.name,
          source_content: fileContent,
          brand_rules: brandSection
        }
      });
    } catch (error) {
      console.error('Failed to create presentation from file:', error);
    }
  };

  const handleConvertFileToArtifact = async (projectId: string, doc: Document, artifactType: ArtifactType) => {
    try {
      await appApi.convertFileToArtifact(projectId, doc.id, artifactType);

      // Close the old project file
      handleDocumentClose(doc.id);

      toast({
        title: 'Success',
        description: `File converted to ${artifactType} artifact`,
      });
      
      // Refresh artifacts and project files list
      if (activeProject && activeProject.id === projectId) {
        // Refresh artifacts
        const updatedArtifacts = await appApi.listArtifacts(projectId);
        setArtifacts(updatedArtifacts);
        
        // Refresh project files list (to show it moved out of root)
        const files = await appApi.getProjectFiles(projectId, 'mtime');
        const updatedDocs = files.map(fileName => ({
          id: fileName,
          name: fileName,
          type: fileName.startsWith('chat-') ? 'chat' : 'document',
          content: ''
        }));
        
        setActiveProject(prev => prev ? { ...prev, documents: updatedDocs } : null);
        setProjects(prev => prev.map(p => p.id === projectId ? { ...p, documents: updatedDocs } : p));
      }
    } catch (error) {
      console.error('Failed to convert file to artifact:', error);
      toast({
        title: 'Error',
        description: error instanceof Error ? error.message : String(error),
        variant: 'destructive'
      });
    }
  };

  const handleSkillSave = async (updatedSkill: Skill) => {
    // Update local state
    setSkills(prev => {
      const exists = prev.some(s => s.id === updatedSkill.id);
      if (exists) {
        return prev.map(s => s.id === updatedSkill.id ? updatedSkill : s);
      }
      // If it's a new skill, add it
      return [...prev, updatedSkill];
    });

    // Update the open document if it exists (to keep name in sync)
    setOpenDocuments(prev => prev.map(doc => {
      // If this document is a skill, check if it's the one we just saved
      // We check for ID match OR if it's a draft document (assuming only one draft can be saved at a time from its own editor)
      if (doc.type === 'skill' && (doc.id === `skill-${updatedSkill.id}` || doc.id.includes('draft-'))) {
        return {
          ...doc,
          id: `skill-${updatedSkill.id}`,
          name: updatedSkill.name,
          content: JSON.stringify(updatedSkill)
        };
      }
      return doc;
    }));

    // Update active document if it's this skill
    setActiveDocument(prev => {
      if (prev?.type === 'skill' && (prev.id === `skill-${updatedSkill.id}` || prev.id.includes('draft-'))) {
        return {
          ...prev,
          id: `skill-${updatedSkill.id}`,
          name: updatedSkill.name,
          content: JSON.stringify(updatedSkill)
        };
      }
      return prev;
    });
  };

  const handleProjectSettings = () => {
    handleDocumentOpen(projectSettingsDocument);
  };

  const handleGlobalSettings = (section?: string) => {
    const doc = { ...globalSettingsDocument, content: section || 'ai' };
    handleDocumentOpen(doc);
  };

  const handleOpenWelcome = () => {
    handleDocumentOpen(welcomeDocument);
  };

  const handleNewFile = () => {
    if (!activeProject) {
      toast({
        title: 'Error',
        description: 'No active project selected',
        variant: 'destructive'
      });
      return;
    }

    setFileDialogPrefix('');
    setShowFileDialog(true);
  };

  const handleAddFileToProject = (projectId: string, folderPrefix = '') => {
    const project = projects.find(p => p.id === projectId);
    if (project) {
      handleProjectSelect(project);
      setFileDialogPrefix(folderPrefix);
      setShowFileDialog(true);
    }
  };

  const handleDeleteProject = async (projectId: string) => {
    try {
      await appApi.deleteProject(projectId);
      
      // Optimistic update
      setProjects(prev => prev.filter(p => p.id !== projectId));
      
      if (activeProject?.id === projectId) {
        setActiveProject(null);
        setOpenDocuments([]);
        setActiveDocument(null);
        setActiveWorkflow(null);
        setWorkflows([]);
        setArtifacts([]);
        
        // Clear last project ID
        try {
          const settings = await appApi.getGlobalSettings();
          if (settings.lastProjectId === projectId) {
            await appApi.patchGlobalSettings({ lastProjectId: '' });
          }
        } catch (e) {
          console.error('Failed to clear last project ID on delete:', e);
        }
      }
      toast({ title: 'Success', description: 'Product deleted' });
    } catch (error) {
      console.error('Failed to delete project:', error);
      toast({
        title: 'Error',
        description: error instanceof Error ? error.message : String(error),
        variant: 'destructive'
      });
    }
  };

  const handleImportDocument = async (projectId?: string) => {
    const targetProjectId = projectId || activeProjectRef.current?.id;
    if (!targetProjectId) {
      toast({
        title: 'No Product Selected',
        description: 'Please select a product before importing a document.',
        variant: 'destructive'
      });
      return;
    }



    try {
    const selected = await runtimeOpen({
        multiple: false,
        filters: [{
          name: 'Documents',
          extensions: ['docx', 'pdf', 'vtt', 'md', 'txt']
        }]
      });

      if (!selected || typeof selected !== 'string') return;

      toast({ title: 'Importing...', description: 'Importing document into project' });

      let newFileName: string;
      if (selected.toLowerCase().endsWith('.vtt')) {
        toast({ title: 'Summarizing...', description: 'Analyzing transcript with AI' });
        newFileName = await appApi.importTranscript(targetProjectId, selected);
      } else {
        newFileName = await appApi.importDocument(targetProjectId, selected);
      }

      // Refresh project files optimistically
      const files = await appApi.getProjectFiles(targetProjectId, 'mtime');
      const docs = files.map(f => ({ id: f, name: f, type: 'document', content: '' }));

      setProjects(prev => prev.map(p => p.id === targetProjectId ? { ...p, documents: docs } : p));
      if (activeProject?.id === targetProjectId) {
        setActiveProject(prev => prev ? { ...prev, documents: docs } : null);
        // Open the imported document
        const newDoc: Document = { id: newFileName, name: newFileName, type: 'document', content: '' };
        handleDocumentOpen(newDoc);
      }

      toast({ title: 'Success', description: `Document imported as ${newFileName}` });
    } catch (error) {
      console.error('Import failed:', error);
      const errMsg = error instanceof Error ? error.message : String(error);

      if (errMsg.includes('PANDOC_MISSING')) {
        // Emit an event to ChatPanel
        await appApi.emit('chat:add-message', {
          role: 'assistant',
          content: 'I noticed that **Pandoc** is missing on your system. It is required for importing and exporting documents.\n\n<PROPOSE_CONFIG>{"type":"install_pandoc"}</PROPOSE_CONFIG>'
        });
        toast({
          title: 'Pandoc Required',
          description: 'Check the chat for installation instructions.',
          variant: 'destructive'
        });
      } else {
        toast({
          title: 'Import Failed',
          description: errMsg,
          variant: 'destructive'
        });
      }
    }
  };

  const handleExportDocument = async (projectId?: string, doc?: Document) => {
    const targetProjectId = projectId || activeProjectRef.current?.id;
    const documentToExport = doc || activeDocumentRef.current;

    if (!targetProjectId || !documentToExport || documentToExport.type !== 'document') {
      toast({
        title: 'Nothing to Export',
        description: 'Please open a document to export it.',
        variant: 'destructive'
      });
      return;
    }



    try {
      const isPdf = documentToExport.name.toLowerCase().endsWith('.pdf');
      const isDocx = documentToExport.name.toLowerCase().endsWith('.docx');
      
      let suggestedName = documentToExport.name.split('/').pop() || 'document';
      // Remove extensions (.md, .pdf, .docx etc) - handles double extensions like .md.pdf
      suggestedName = suggestedName.replace(/\.md/i, '').replace(/\.(pdf|docx)$/i, '');
      
      // Re-append target extension for the dialog if we know it
      if (isPdf && !suggestedName.toLowerCase().endsWith('.pdf')) suggestedName += '.pdf';
      else if (isDocx && !suggestedName.toLowerCase().endsWith('.docx')) suggestedName += '.docx';

      const selected = await runtimeSave({
        filters: [
          { name: 'Word Document', extensions: ['docx'] },
          { name: 'PDF Document', extensions: ['pdf'] }
        ],
        defaultPath: suggestedName
      });

      if (!selected) return;

      toast({ title: 'Exporting...', description: 'Exporting document to target format' });

      // Determine format from selection, fallback to what was originally requested if missing
      let format = 'docx';
      if (selected.toLowerCase().endsWith('.pdf')) {
        format = 'pdf';
      } else if (selected.toLowerCase().endsWith('.docx')) {
        format = 'docx';
      } else if (isPdf) {
        format = 'pdf';
      }
      
      await appApi.exportDocument(targetProjectId, documentToExport.id, selected, format);

      toast({ title: 'Success', description: `Document exported successfully to ${selected}` });
    } catch (error) {
      console.error('Export failed:', error);
      const errMsg = error instanceof Error ? error.message : String(error);

      if (errMsg.includes('PANDOC_MISSING')) {
        await appApi.emit('chat:add-message', {
          role: 'assistant',
          content: 'I noticed that **Pandoc** is missing on your system. It is required for exporting documents.\n\n<PROPOSE_CONFIG>{"type":"install_pandoc"}</PROPOSE_CONFIG>'
        });
        toast({
          title: 'Pandoc Required',
          description: 'Check the chat for installation instructions.',
          variant: 'destructive'
        });
      } else {
        toast({
          title: 'Export Failed',
          description: errMsg,
          variant: 'destructive'
        });
      }
    }
  };

  const handleInstallPandoc = async () => {
    const ua = navigator.userAgent.toLowerCase();
    const command = ua.includes('mac')
      ? 'brew install pandoc'
      : ua.includes('win')
        ? 'winget install JohnMacFarlane.Pandoc'
        : 'sudo apt install pandoc';

    try {
      await navigator.clipboard?.writeText(command);
      toast({
        title: 'Install Pandoc Manually',
        description: `Copied "${command}" to clipboard. Run it in your terminal, then retry export.`,
      });
    } catch {
      toast({
        title: 'Install Pandoc Manually',
        description: `Run "${command}" in your terminal (or install from pandoc.org), then retry export.`,
      });
    }
  };


  const handleDeleteFile = async (projectId: string, fileName: string) => {
    try {
      await appApi.deleteMarkdownFile(projectId, fileName);
        // Close if open
        handleDocumentClose(fileName);
      toast({ title: 'Success', description: 'File deleted' });
    } catch (error) {
      console.error('Failed to delete file:', error);
      toast({
        title: 'Error',
        description: error instanceof Error ? error.message : String(error),
        variant: 'destructive'
      });
    }
  };

  const handleRenameProject = async (projectId: string, newName: string) => {
    try {
      await appApi.renameProject(projectId, newName);
      // Optimistic update
      setProjects(prev => prev.map(p => p.id === projectId ? { ...p, name: newName } : p));
      toast({ title: 'Success', description: 'Project renamed' });
    } catch (error) {
      console.error('Failed to rename project:', error);
      toast({
        title: 'Error',
        description: error instanceof Error ? error.message : String(error),
        variant: 'destructive'
      });
    }
  };

  const handleRenameFile = async (projectId: string, fileId: string, newName: string) => {
    if (fileId === newName) return;
    const lockId = beginEditorPathTransition({ projectId, filePath: fileId });
    try {
      await flushOpenEditor({ projectId, filePath: fileId });
      await appApi.renameFile(projectId, fileId, newName);
      if (activeProjectRef.current?.id === projectId) {
        suppressEditorUnmountFlush({ projectId, filePath: fileId });

        // Update open documents if the renamed file is open
        setOpenDocuments(prev => prev.map(doc => {
          if (doc.id === fileId) {
            return { ...doc, id: newName, name: newName };
          }
          return doc;
        }));

        // Update active document if it's the one being renamed
        setActiveDocument(prev => prev && prev.id === fileId ? { ...prev, id: newName, name: newName } : prev);
      }

      // Refresh project files and artifacts to update sidebar correctly
      if (activeProjectRef.current?.id === projectId) {
        const [files, updatedArtifacts] = await Promise.all([
          appApi.getProjectFiles(projectId, 'mtime'),
          appApi.listArtifacts(projectId)
        ]);
        if (activeProjectRef.current?.id !== projectId) return;

        const updatedDocs = files.map((f: string) => ({
          id: f,
          name: f,
          type: f.startsWith('chat-') ? 'chat' : 'document',
          content: ''
        }));

        setArtifacts(updatedArtifacts);
        setActiveProject(prev => prev?.id === projectId ? { ...prev, documents: updatedDocs } : prev);
        setProjects(prev => prev.map(p => p.id === projectId ? { ...p, documents: updatedDocs } : p));
        window.dispatchEvent(new CustomEvent('productos:project-files-changed', { detail: { projectId } }));
      } else {
        // If it's not the active project, still update the projects list if we can
        const updatedProjectList = await appApi.getAllProjects();
        // Note: we can't easily populate documents for all projects here without multiple calls,
        // but the active one is the most important. 
        // For others, they will refresh when selected.
        setProjects(prev => prev.map((p: WorkspaceProject) => {
          const match = updatedProjectList.find((up: any) => up.id === p.id);
          return match ? { ...p, name: match.name } : p;
        }));
      }

      toast({ title: 'Success', description: 'File renamed successfully' });
    } catch (error) {
      console.error('Failed to rename file:', error);
      toast({
        title: 'Error',
        description: error instanceof Error ? error.message : String(error),
        variant: 'destructive'
      });
    } finally {
      endEditorPathTransition(lockId);
    }
  };

  const handleImportSkill = async (npxCommand: string) => {
    try {
      const importedSkill = await appApi.importSkill(npxCommand);

      toast({
        title: 'Success',
        description: `Skill "${importedSkill.name}" imported successfully!`
      });

      // Refresh skills list
      const loadedSkills = await appApi.getAllSkills();
      setSkills(loadedSkills);
      setShowImportSkillDialog(false);
    } catch (error) {
      console.error('Failed to import skill:', error);
      throw error; // Re-throw so dialog can show error
    }
  };

  const handleFileFormSubmit = async (fileName: string) => {
    if (!activeProject) {
      return;
    }

    try {
      const isHtml = /\.(html|htm)$/i.test(fileName);
      // Create an empty file with the filename as H1 title
      const title = fileName.replace(/\.(md|html|htm|csv|txt)$/i, '').split('/').pop()?.replace(/-/g, ' ').replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase()) || fileName;
      const initialContent = isHtml
        ? `<!DOCTYPE html>\n<html lang="en">\n<head>\n  <meta charset="UTF-8" />\n  <title>${title}</title>\n  <style>\n    body { font-family: system-ui, -apple-system, sans-serif; line-height: 1.6; max-width: 800px; margin: 2rem auto; padding: 0 1.5rem; color: #1e293b; }\n  </style>\n</head>\n<body>\n  <h1>${title}</h1>\n  <p></p>\n</body>\n</html>\n`
        : `# ${title}\n\n`;
      await appApi.writeMarkdownFile(activeProject.id, fileName, initialContent);

      // Create document object and open it
      const newDoc: Document = {
        id: fileName,
        name: fileName,
        type: 'document',
        content: initialContent
      };

      handleDocumentOpen(newDoc);
      setShowFileDialog(false);

      toast({
        title: 'Success',
        description: `File "${fileName}" created successfully`
      });

      // Update project files optimistically
      const updatedDocuments = [
        ...(activeProject.documents || []),
        newDoc
      ];

      const projectWithDocs: WorkspaceProject = {
        ...activeProject,
        documents: updatedDocuments
      };

      // Update both projects list and active project reference
      setProjects(prev => prev.map(p => p.id === activeProject.id ? projectWithDocs : p));
      setActiveProject(projectWithDocs);

      // Close the dialog
      setShowFileDialog(false);
    } catch (error) {
      console.error('Failed to create new file:', error);
      toast({
        title: 'Error',
        description: `Failed to create file: ${error}`,
        variant: 'destructive'
      });
    }
  };

  const handleCloseFile = () => {
    if (activeDocument) {
      handleDocumentClose(activeDocument.id);
    }
  };

  const handleCloseOthers = (docId: string) => {
    const doc = openDocuments.find(d => d.id === docId);
    if (doc) {
      setOpenDocuments([doc]);
      setActiveDocument(doc);
    }
  };

  const handleCloseRight = (docId: string) => {
    const index = openDocuments.findIndex(d => d.id === docId);
    if (index !== -1) {
      const newDocs = openDocuments.slice(0, index + 1);
      setOpenDocuments(newDocs);
      // If active doc was closed (it was to the right), set active to the current doc
      if (activeDocument && !newDocs.find(d => d.id === activeDocument.id)) {
        setActiveDocument(openDocuments[index]);
      }
    }
  };

  const handleCloseAll = () => {
    setOpenDocuments([]);
    setActiveDocument(null);
  };

  const handleCloseProject = async () => {
    if (!activeProject) {
      toast({
        title: 'Info',
        description: 'No product is currently open',
      });
      return;
    }

    // Close all open documents
    setOpenDocuments([welcomeDocument]);
    setActiveDocument(welcomeDocument);

    // Clear active project
    const closedProjectId = activeProject.id;
    setActiveProject(null);

    // Clear last project ID
    try {
      const settings = await appApi.getGlobalSettings();
      if (settings.lastProjectId === closedProjectId) {
        await appApi.patchGlobalSettings({ lastProjectId: '' });
      }
    } catch (e) {
      console.error('Failed to clear last project ID on close:', e);
    }

    toast({
      title: 'Project Closed',
      description: `"${activeProject.name}" has been closed`
    });
  };

  const handleExit = async () => {
    try {
      console.log("Clicked on Exit");
      setIsShuttingDown(true);
      
      // Wait for animation to be seen
      await new Promise(resolve => setTimeout(resolve, 1500));
      
      await appApi.shutdownApp();
      
      // Redirect to server-stopped.html
      window.location.href = "/server-stopped.html";
    } catch (error) {
      console.error('Failed to exit:', error);
      setIsShuttingDown(false);
      window.close();
    }
  };

  // Edit menu handlers
  const handleUndo = () => {
    document.execCommand('undo');
  };

  const handleRedo = () => {
    document.execCommand('redo');
  };

  const handleCut = () => {
    document.execCommand('cut');
  };

  const handleCopy = () => {
    document.execCommand('copy');
  };

  const handlePaste = () => {
    document.execCommand('paste');
  };

  const handleFind = () => {
    setFindMode('find');
    setShowFindDialog(true);
  };

  const handleReplace = () => {
    setFindMode('replace');
    setShowFindDialog(true);
  };

  const handleFindText = (searchText: string, options: FindOptions) => {
    try {
      if (!searchText) return;

      // Get the main content area
      const contentArea = document.querySelector('.main-panel') || document.body;
      const textContent = contentArea.textContent || '';

      // Prepare search text based on options
      let searchPattern = searchText;
      if (!options.caseSensitive) {
        searchPattern = searchPattern.toLowerCase();
      }

      // Build regex pattern for whole word matching
      let regex: RegExp;
      if (options.wholeWord) {
        const escapedSearch = searchPattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        regex = new RegExp(`\\b${escapedSearch}\\b`, options.caseSensitive ? 'g' : 'gi');
      } else {
        const escapedSearch = searchPattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        regex = new RegExp(escapedSearch, options.caseSensitive ? 'g' : 'gi');
      }

      // Search for matches in text content
      const compareText = options.caseSensitive ? textContent : textContent.toLowerCase();
      const matches = compareText.match(regex);

      if (!matches || matches.length === 0) {
        toast({
          title: 'Not Found',
          description: `No matches found for "${searchText}"`,
        });
        return;
      }

      // Use CSS.highlights API if available (modern browsers)
      if ('highlights' in CSS) {
        const cssHighlights = (CSS as any).highlights;

        // Clear previous highlights
        cssHighlights.clear();

        // Create ranges for all matches
        const ranges: Range[] = [];
        const walker = document.createTreeWalker(
          contentArea,
          NodeFilter.SHOW_TEXT,
          null
        );

        let node: Node | null;
        while ((node = walker.nextNode())) {
          const text = node.textContent || '';
          const compareNodeText = options.caseSensitive ? text : text.toLowerCase();
          let match;
          regex.lastIndex = 0; // Reset regex

          while ((match = regex.exec(compareNodeText)) !== null) {
            const range = new Range();
            range.setStart(node, match.index);
            range.setEnd(node, match.index + match[0].length);
            ranges.push(range);
          }
        }

        if (ranges.length > 0) {
          const highlight = new (window as any).Highlight(...ranges);
          cssHighlights.set('search-results', highlight);

          // Scroll to first match
          ranges[0].startContainer.parentElement?.scrollIntoView({
            behavior: 'smooth',
            block: 'center'
          });

          toast({
            title: 'Found',
            description: `Found ${matches.length} match${matches.length > 1 ? 'es' : ''}`,
          });
        }
      } else {
        // Fallback: Use CSS classes and DOM manipulation for older browsers
        // Clear previous highlights
        contentArea.querySelectorAll('.search-highlight').forEach(el => {
          const parent = el.parentNode;
          if (parent) {
            parent.replaceChild(document.createTextNode(el.textContent || ''), el);
            parent.normalize(); // Merge adjacent text nodes
          }
        });

        const walker = document.createTreeWalker(
          contentArea,
          NodeFilter.SHOW_TEXT,
          null
        );

        let node: Node | null;
        let firstMatch: Node | null = null;

        while ((node = walker.nextNode())) {
          const text = node.textContent || '';
          const compareNodeText = options.caseSensitive ? text : text.toLowerCase();
          let match;
          regex.lastIndex = 0;

          const matches: { index: number; length: number }[] = [];
          while ((match = regex.exec(compareNodeText)) !== null) {
            matches.push({ index: match.index, length: match[0].length });
          }

          if (matches.length > 0 && node.parentElement) {
            const parent = node.parentElement;
            const fragment = document.createDocumentFragment();
            let lastIndex = 0;

            matches.forEach(({ index, length }) => {
              // Add text before match
              if (index > lastIndex) {
                fragment.appendChild(document.createTextNode(text.substring(lastIndex, index)));
              }

              // Add highlighted match
              const mark = document.createElement('mark');
              mark.className = 'search-highlight';
              mark.style.backgroundColor = '#ffeb3b';
              mark.style.color = '#000';
              mark.textContent = text.substring(index, index + length);
              fragment.appendChild(mark);

              if (!firstMatch) firstMatch = mark;
              lastIndex = index + length;
            });

            // Add remaining text
            if (lastIndex < text.length) {
              fragment.appendChild(document.createTextNode(text.substring(lastIndex)));
            }

            parent.replaceChild(fragment, node);
          }
        }

        // Scroll to first match
        if (firstMatch) {
          (firstMatch as HTMLElement).scrollIntoView({
            behavior: 'smooth',
            block: 'center'
          });
        }

        toast({
          title: 'Found',
          description: `Found ${matches.length} match${matches.length > 1 ? 'es' : ''}`,
        });
      }
    } catch (error) {
      console.error('Find error:', error);
      toast({
        title: 'Find Failed',
        description: error instanceof Error ? error.message : 'Failed to search text',
        variant: 'destructive'
      });
    }
  };

  const handleReplaceText = (searchText: string, replaceText: string, replaceAll: boolean) => {
    try {
      const selection = window.getSelection();
      if (!selection) {
        toast({
          title: 'Replace Failed',
          description: 'Could not access text selection',
          variant: 'destructive'
        });
        return;
      }

      if (replaceAll) {
        // For replace all, we need to work with the document content
        // This is a simplified implementation - in production you'd want to work with the editor's content
        toast({
          title: 'Replace All',
          description: 'Replace all functionality requires editor integration. Please use find and replace individually for now.',
        });
      } else {
        // Replace current selection if it matches
        const selectedText = selection.toString();
        if (selectedText === searchText) {
          // Use modern Selection API instead of deprecated execCommand
          const range = selection.getRangeAt(0);
          range.deleteContents();
          range.insertNode(document.createTextNode(replaceText));

          // Collapse selection to end of inserted text
          range.collapse(false);
          selection.removeAllRanges();
          selection.addRange(range);

          toast({
            title: 'Replaced',
            description: `Replaced "${searchText}" with "${replaceText}"`,
          });
          // Find next occurrence
          const CASE_SENSITIVE = false;
          const BACKWARDS = false;
          const WRAP_AROUND = true;
          const WHOLE_WORD = false;
          const SEARCH_IN_FRAMES = false;
          const SHOW_DIALOG = false;
          const windowWithFind = window as any;
          windowWithFind.find(searchText, CASE_SENSITIVE, BACKWARDS, WRAP_AROUND, WHOLE_WORD, SEARCH_IN_FRAMES, SHOW_DIALOG);
        } else {
          toast({
            title: 'No Match',
            description: 'Current selection does not match search text',
          });
        }
      }
    } catch (error) {
      console.error('Replace error:', error);
      toast({
        title: 'Replace Failed',
        description: error instanceof Error ? error.message : 'Failed to replace text',
        variant: 'destructive'
      });
    }
  };

  const handleFindNext = () => {
    try {
      // Use browser's native find functionality to go to next match
      const CASE_SENSITIVE = false;
      const BACKWARDS = false;
      const WRAP_AROUND = true;
      const WHOLE_WORD = false;
      const SEARCH_IN_FRAMES = false;
      const SHOW_DIALOG = false;

      const windowWithFind = window as any;
      const found = windowWithFind.find('', CASE_SENSITIVE, BACKWARDS, WRAP_AROUND, WHOLE_WORD, SEARCH_IN_FRAMES, SHOW_DIALOG);

      if (!found) {
        toast({
          title: 'No More Matches',
          description: 'No more matches found',
        });
      }
    } catch (error) {
      console.error('Find next error:', error);
      toast({
        title: 'Find Next Failed',
        description: error instanceof Error ? error.message : 'Failed to find next match',
        variant: 'destructive'
      });
    }
  };

  const handleFindPrevious = () => {
    try {
      // Use browser's native find functionality to go to previous match
      const CASE_SENSITIVE = false;
      const BACKWARDS = true;
      const WRAP_AROUND = true;
      const WHOLE_WORD = false;
      const SEARCH_IN_FRAMES = false;
      const SHOW_DIALOG = false;

      const windowWithFind = window as any;
      const found = windowWithFind.find('', CASE_SENSITIVE, BACKWARDS, WRAP_AROUND, WHOLE_WORD, SEARCH_IN_FRAMES, SHOW_DIALOG);

      if (!found) {
        toast({
          title: 'No More Matches',
          description: 'No more matches found',
        });
      }
    } catch (error) {
      console.error('Find previous error:', error);
      toast({
        title: 'Find Previous Failed',
        description: error instanceof Error ? error.message : 'Failed to find previous match',
        variant: 'destructive'
      });
    }
  };

  const handleFindInFiles = async () => {
    if (!activeProject) {
      toast({
        title: 'No Product Selected',
        description: 'Please select a product to search in files',
        variant: 'destructive'
      });
      return;
    }

    // Open the find-in-files dialog
    setShowFindInFilesDialog(true);
  };

  const handleFindInFilesSearch = async (searchText: string, options: FindOptions) => {
    if (!activeProject) return;

    try {
      const matches = await appApi.searchInFiles(
        activeProject.id,
        searchText,
        options.caseSensitive,
        options.useRegex
      );

      if (matches.length === 0) {
        toast({
          title: 'No Matches Found',
          description: `No matches found for "${searchText}" in project files`,
        });
      } else {
        // Show results in a toast
        const fileCount = new Set(matches.map(m => m.file_name)).size;
        toast({
          title: 'Search Complete',
          description: `Found ${matches.length} matches in ${fileCount} files. Opening first match...`,
        });
        console.log('Search results:', matches);

        // Open the first file with the match
        if (matches.length > 0) {
          const firstMatch = matches[0];
          try {
            // Read the file content
            const content = await appApi.readMarkdownFile(activeProject.id, firstMatch.file_name);

            // Create a document for the file
            const doc: Document = {
              id: firstMatch.file_name,
              name: firstMatch.file_name,
              type: 'document',
              content: content
            };

            // Open the document
            handleDocumentOpen(doc);

            // After a short delay to allow the document to render, scroll to the line
            setTimeout(() => {
              // Try to find and highlight the line in the rendered content
              const lineNumber = firstMatch.line_number;

              // Find all text nodes and locate the line
              const contentArea = document.querySelector('.main-panel');
              if (contentArea) {
                // Split content by lines and find the target line
                const lines = content.split('\n');
                if (lineNumber > 0 && lineNumber <= lines.length) {
                  const targetLine = lines[lineNumber - 1];

                  // Use CSS.highlights API if available
                  if ('highlights' in CSS) {
                    const cssHighlights = (CSS as any).highlights;
                    cssHighlights.clear();

                    // Create a tree walker to find text nodes
                    const walker = document.createTreeWalker(
                      contentArea,
                      NodeFilter.SHOW_TEXT,
                      null
                    );

                    let node: Node | null;
                    const ranges: Range[] = [];

                    while ((node = walker.nextNode())) {
                      const text = node.textContent || '';
                      if (text.includes(targetLine.trim()) || text.includes(searchText)) {
                        const range = new Range();
                        range.selectNodeContents(node);
                        ranges.push(range);

                        // Scroll to this node
                        node.parentElement?.scrollIntoView({
                          behavior: 'smooth',
                          block: 'center'
                        });
                        break;
                      }
                    }

                    if (ranges.length > 0) {
                      const highlight = new (window as any).Highlight(...ranges);
                      cssHighlights.set('search-results', highlight);
                    }
                  } else {
                    // Fallback: Use CSS classes for older browsers
                    // Clear previous highlights
                    contentArea.querySelectorAll('.search-highlight').forEach(el => {
                      const parent = el.parentNode;
                      if (parent) {
                        parent.replaceChild(document.createTextNode(el.textContent || ''), el);
                        parent.normalize();
                      }
                    });

                    const walker = document.createTreeWalker(
                      contentArea,
                      NodeFilter.SHOW_TEXT,
                      null
                    );

                    let node: Node | null;
                    while ((node = walker.nextNode())) {
                      const text = node.textContent || '';
                      if (text.includes(targetLine.trim()) || text.includes(searchText)) {
                        const parent = node.parentElement;
                        if (parent) {
                          const mark = document.createElement('mark');
                          mark.className = 'search-highlight';
                          mark.style.backgroundColor = '#ffeb3b';
                          mark.style.color = '#000';
                          mark.textContent = text;
                          parent.replaceChild(mark, node);

                          // Scroll to highlighted element
                          mark.scrollIntoView({
                            behavior: 'smooth',
                            block: 'center'
                          });
                        }
                        break;
                      }
                    }
                  }
                }
              }
            }, 500);

          } catch (error) {
            console.error('Failed to open file:', error);
            toast({
              title: 'Error',
              description: `Failed to open file: ${firstMatch.file_name}`,
              variant: 'destructive'
            });
          }
        }
      }
    } catch (error) {
      console.error('Search in files error:', error);
      toast({
        title: 'Search Failed',
        description: error instanceof Error ? error.message : 'Failed to search in files',
        variant: 'destructive'
      });
    } finally {
      setShowFindInFilesDialog(false);
    }
  };

  const handleReplaceInFiles = async () => {
    if (!activeProject) {
      toast({
        title: 'No Product Selected',
        description: 'Please select a product to replace in files',
        variant: 'destructive'
      });
      return;
    }

    // Open the replace-in-files dialog
    setShowReplaceInFilesDialog(true);
  };

  const handleReplaceInFilesSearch = async (searchText: string, replaceText: string) => {
    if (!activeProject) return;

    try {
      // First, find all matches
      const matches = await appApi.searchInFiles(activeProject.id, searchText, false, false);

      if (matches.length === 0) {
        toast({
          title: 'No Matches Found',
          description: `No matches found for "${searchText}" in project files`,
        });
        return;
      }

      // Get unique file names
      const fileNames: string[] = Array.from(new Set(matches.map((m: any) => m.file_name)));

      // Store data and show confirmation via toast with action
      setPendingReplaceData({ searchText, replaceText, matches, fileNames });

      toast({
        title: 'Confirm Replacement',
        description: `Replace ${matches.length} occurrences in ${fileNames.length} files?`,
        action: (
          <div className="flex gap-2">
            <Button
              size="sm"
              onClick={() => confirmReplaceInFiles()}
            >
              Replace
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setPendingReplaceData(null)}
            >
              Cancel
            </Button>
          </div>
        ),
      });

      setShowReplaceInFilesDialog(false);
    } catch (error) {
      console.error('Replace in files error:', error);
      toast({
        title: 'Replace Failed',
        description: error instanceof Error ? error.message : 'Failed to search for replacements',
        variant: 'destructive'
      });
      setShowReplaceInFilesDialog(false);
    }
  };

  const confirmReplaceInFiles = async () => {
    if (!pendingReplaceData || !activeProject) return;

    const { searchText, replaceText, fileNames } = pendingReplaceData;

    try {
      // Perform replacement
      const replacementCount = await appApi.replaceInFiles(
        activeProject.id,
        searchText,
        replaceText,
        false,
        fileNames
      );

      toast({
        title: 'Replace Complete',
        description: `Replaced ${replacementCount} occurrences in ${fileNames.length} files`,
      });
    } catch (error) {
      console.error('Replace in files error:', error);
      toast({
        title: 'Replace Failed',
        description: error instanceof Error ? error.message : 'Failed to replace in files',
        variant: 'destructive'
      });
    } finally {
      setPendingReplaceData(null);
    }
  };

  // Selection menu handlers
  const handleSelectAll = () => {
    document.execCommand('selectAll');
  };

  const handleExpandSelection = () => {
    try {
      const selection = window.getSelection();
      if (!selection || selection.rangeCount === 0) {
        toast({
          title: 'No Selection',
          description: 'Please select some text first',
          variant: 'destructive'
        });
        return;
      }

      const range = selection.getRangeAt(0);
      const container = range.commonAncestorContainer;

      // If we're in a text node, expand to the parent element
      if (container.nodeType === Node.TEXT_NODE && container.parentElement) {
        const newRange = document.createRange();
        newRange.selectNodeContents(container.parentElement);
        selection.removeAllRanges();
        selection.addRange(newRange);
      } else if (container.parentElement) {
        // Expand to parent element
        const newRange = document.createRange();
        newRange.selectNodeContents(container.parentElement);
        selection.removeAllRanges();
        selection.addRange(newRange);
      }
    } catch (error) {
      console.error('Failed to expand selection:', error);
      toast({
        title: 'Expand Selection Failed',
        description: error instanceof Error ? error.message : 'Failed to expand selection',
        variant: 'destructive'
      });
    }
  };

  const handleCopyAsMarkdown = async () => {
    try {
      // Get the current selection
      const selection = window.getSelection();
      if (!selection || selection.toString().length === 0) {
        toast({
          title: 'No Selection',
          description: 'Please select some text to copy as markdown',
          variant: 'destructive'
        });
        return;
      }

      // Try to find the chat message element that contains the selection
      let markdownContent = selection.toString();

      // Check if selection is within a chat message
      const range = selection.getRangeAt(0);
      let container: Node | null = range.commonAncestorContainer;

      // Traverse up to find the message container
      while (container && container !== document.body) {
        const element = container.nodeType === Node.ELEMENT_NODE ? container as Element : container.parentElement;
        if (element) {
          // Look for the message content attribute or data attribute
          const messageElement = element.closest('[data-message-content]');
          if (messageElement) {
            const content = messageElement.getAttribute('data-message-content');
            if (content) {
              // If we found the full message content, check if user selected part of it
              const selectedText = selection.toString();
              if (content.includes(selectedText) || selectedText.length > 20) {
                // If selection is substantial or matches, use the markdown content
                markdownContent = content;
              } else {
                // For partial selections, try to preserve markdown formatting
                markdownContent = selectedText;
              }
              break;
            }
          }
        }
        container = container.parentNode as Node | null;
      }

      // Copy to clipboard
      await navigator.clipboard.writeText(markdownContent);

      toast({
        title: 'Copied',
        description: 'Selection copied to clipboard as markdown'
      });
    } catch (error) {
      console.error('Failed to copy as markdown:', error);
      toast({
        title: 'Copy Failed',
        description: error instanceof Error ? error.message : 'Failed to copy selection to clipboard',
        variant: 'destructive'
      });
    }
  };

  // Help menu handlers
  const handleReleaseNotes = () => {
    window.open('https://github.com/AIResearchFactory/productOS/releases', '_blank', 'noopener,noreferrer');
  };

  const handleDocumentation = () => {
    window.open('https://github.com/AIResearchFactory/productOS/blob/main/docs/README.md', '_blank', 'noopener,noreferrer');
  };

  const handleCheckForUpdates = () => {
    checkAppForUpdates(true);
  };

  const toggleTheme = async () => {
    // If we are currently in system mode, the next toggle should be the opposite of the resolved theme
    const nextTheme = resolvedTheme === 'dark' ? 'light' : 'dark';
    setTheme(nextTheme);
    document.documentElement.classList.toggle('dark', nextTheme === 'dark');

    // Track telemetry event
    trackEvent('change_theme', { theme: nextTheme, origin: 'workspace_toggle' }, globalSettings?.telemetry?.enabled);

    // Notify other components (like Settings) of the change
    window.dispatchEvent(new CustomEvent('productos:theme-changed', {
      detail: { theme: nextTheme, origin: 'workspace' }
    }));

    try {
      await appApi.patchGlobalSettings({ theme: nextTheme });
    } catch (error) {
      console.error('Failed to save theme setting:', error);
    }
  };

  // Listen for chat user message dispatch on all platforms
  useEffect(() => {
    let cancelled = false;
    let unlistenFn: (() => void) | null = null;
    let unlistenSessionFn: (() => void) | null = null;

    runtimeListen('chat:send-user-message', () => setShowChat(true)).then((fn) => {
      if (cancelled) fn();
      else unlistenFn = fn;
    });

    runtimeListen('chat:load-session', () => {
      setShowChat(true);
      setShowResearchLog(false);
    }).then((fn) => {
      if (cancelled) fn();
      else unlistenSessionFn = fn;
    });

    const handleWindowLoadSession = () => {
      setShowChat(true);
      setShowResearchLog(false);
    };
    window.addEventListener('chat:load-session', handleWindowLoadSession);

    return () => {
      cancelled = true;
      if (unlistenFn) unlistenFn();
      if (unlistenSessionFn) unlistenSessionFn();
      window.removeEventListener('chat:load-session', handleWindowLoadSession);
    };
  }, []);

  useEffect(() => {
    if (projects.length > 0 || activeProject) {
      return;
    }

    setOpenDocuments([welcomeDocument]);
    setActiveDocument(welcomeDocument);
  }, [projects.length, activeProject]);

  // Show onboarding if requested
  const handleArtifactMarkdownImport = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    try {
      if (!activeProject) {
        toast({ title: 'No Product Selected', description: 'Please select a product first.', variant: 'destructive' });
        return;
      }

      const markdown = await file.text();
      const headingMatch = markdown.match(/^#\s+(.+)$/m);
      const inferredTitle = (headingMatch?.[1] || file.name.replace(/\.md$/i, '')).trim();
      const artifactType = pendingArtifactImportTypeRef.current;

      const artifact = await appApi.createArtifact(activeProject.id, artifactType, inferredTitle || 'Imported Artifact');
      const updatedArtifact = {
        ...artifact,
        content: markdown,
        updated: new Date().toISOString(),
        metadata: {
          ...(artifact.metadata || {}),
          importedFromFile: file.name,
          importedAt: new Date().toISOString(),
        },
      };

      await appApi.saveArtifact(updatedArtifact);
      setArtifacts(prev => {
        const next = prev.filter((a: Artifact) => a.id !== updatedArtifact.id);
        return [updatedArtifact, ...next];
      });
      setActiveArtifactId(updatedArtifact.id);

      toast({ title: 'Artifact Imported', description: `Imported "${inferredTitle}" as ${artifactType}.` });
    } catch (error: any) {
      console.error('Failed to import artifact markdown:', error);
      toast({
        title: 'Import Failed',
        description: error?.message || 'Could not import markdown artifact.',
        variant: 'destructive',
      });
    } finally {
      event.target.value = '';
    }
  };

  // Composition Hooks for Logic domains
  useFileWatcherEvents({
    activeProject, activeDocument, setProjects, setActiveProject, setActiveDocument,
    setWorkflows, setArtifacts, setArtifactFolders, highlightNewFiles,
    enabled: coordinationState.isPrimary
  });

  useKeyboardShortcuts({
    onNewProject: handleNewProject,
    onNewFile: handleNewFile,
    onCloseFile: () => activeDocument && handleDocumentClose(activeDocument.id),
    onCloseProject: handleCloseProject,
    onOpenSettings: () => handleGlobalSettings(),
    onExit: handleExit
  }, [activeProject, activeDocument]);

  const refreshFallback = async () => {
    if (skillsRef.current.length === 0) {
      appApi.getAllSkills().then(loaded => {
        if (loaded.length > 0) setSkills(loaded);
      }).catch(() => {});
    }
    const requestedProjectId = activeProject?.id;
    if (requestedProjectId && requestedProjectId !== 'new-project') {
        try {
            const files = await appApi.getProjectFiles(requestedProjectId, 'mtime');
            const docs = files.map((f: string) => ({ id: f, name: f, type: 'document', content: '' }));
            loadedProjectIdsRef.current.add(requestedProjectId);
            setProjects(prev => prev.map((p: WorkspaceProject) => p.id === requestedProjectId ? { ...p, documents: docs } : p));
            setActiveProject(prev => prev?.id === requestedProjectId ? { ...prev, documents: docs } : prev);
            const [w, a, folders] = await Promise.all([
              appApi.getProjectWorkflows(requestedProjectId),
              appApi.listArtifacts(requestedProjectId),
              appApi.listArtifactFolders(requestedProjectId).catch(() => [] as string[]),
            ]);
            if (activeProjectRef.current?.id !== requestedProjectId) return;
            setWorkflows(w);
            setArtifacts(a);
            setArtifactFolders(folders);
            window.dispatchEvent(new CustomEvent('productos:project-files-changed', { detail: { projectId: requestedProjectId } }));
        } catch (e) {
            console.error('Refresh fallback failed:', e);
        }
    }
  };

  useEffect(() => {
    const handleRefreshFiles = () => {
      void refreshFallback();
    };
    window.addEventListener('productos:refresh-files', handleRefreshFiles);
    return () => window.removeEventListener('productos:refresh-files', handleRefreshFiles);
  }, [activeProject?.id]);

  useWorkspaceInit({
    setSkills, setGlobalSettings, setTheme, setProjects, setActiveProject,
    enforceUpdatePolicy, checkAppForUpdates, refreshFallback
  });

  if (showOnboarding) {
    return <Onboarding onComplete={handleOnboardingComplete} onSkip={handleOnboardingComplete} />;
  }

  return (
    <div data-testid="workspace-layout" className="h-full w-full overflow-hidden bg-background text-foreground flex flex-col relative">
      <div className="relative z-10 flex flex-col h-full overflow-hidden font-sans">
        <MenuBar
            onNewProject={handleNewProject}
            onNewFile={handleNewFile}
            onCloseFile={handleCloseFile}
            onCloseProject={handleCloseProject}
            onOpenWelcome={handleOpenWelcome}
            onOpenGlobalSettings={handleGlobalSettings}
            onFind={handleFind}
            onReplace={handleReplace}
            onExit={handleExit}
            onUndo={handleUndo}
            onRedo={handleRedo}
            onCut={handleCut}
            onCopy={handleCopy}
            onPaste={handlePaste}
            onFindInFiles={handleFindInFiles}
            onReplaceInFiles={handleReplaceInFiles}
            onSelectAll={handleSelectAll}
            onExpandSelection={handleExpandSelection}
            onCopyAsMarkdown={handleCopyAsMarkdown}
            onReleaseNotes={handleReleaseNotes}
            onDocumentation={handleDocumentation}
            onCheckForUpdates={handleCheckForUpdates}
            onImportDocument={() => handleImportDocument()}
            onExportDocument={() => handleExportDocument()}
          />

        {/* Update notification banner */}
        {updateAvailable && (
          <div className="bg-blue-600 dark:bg-blue-700 text-white px-4 py-2 flex items-center justify-between shadow-md">
            <div className="flex items-center gap-3">
              <Bell className="w-5 h-5 animate-pulse" />
              <span className="text-sm font-medium">
                A new update is available! Click "Check for Updates" to install it.
              </span>
            </div>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setUpdateAvailable(false)}
              className="text-white hover:bg-blue-700 dark:hover:bg-blue-800"
            >
              <X className="w-4 h-4" />
            </Button>
          </div>
        )}

        <TopBar
          activeProject={activeProject}
          projects={projects}
          onProjectSettings={handleProjectSettings}
          onShowResearchLog={() => setShowResearchLog(true)}
          theme={resolvedTheme}
          onToggleTheme={toggleTheme}
          showProductPanel={showProductPanel}
          onToggleProductPanel={() => setShowProductPanel(!showProductPanel)}
          showChat={showChat}
          onToggleChat={() => setShowChat(!showChat)}
          isSidebarOpen={isSidebarOpen}
          onToggleSidebar={() => setIsSidebarOpen(!isSidebarOpen)}
          artifacts={artifacts}
          onProjectSelect={handleProjectSelect}
          onNewProject={handleNewProject}
          onDeleteProject={handleDeleteProject}
          isAgentRunning={isAgentRunning}
        />

        <div className="flex flex-1 overflow-hidden">
          <ShutdownOverlay isShuttingDown={isShuttingDown} />
          <DuplicateInstanceOverlay
            coordinationState={coordinationState}
            onClaimPrimary={() => instanceCoordinator.claimPrimary()}
          />
          <Sidebar
              projects={projects}
              flyoutWidth={sidebarWidth}
              isResizing={isResizingSidebar}
              skills={skills}
              activeProject={activeProject}
              showProductPanel={showProductPanel}
              onToggleProductPanel={setShowProductPanel}
              activeDocument={activeDocument}
              activeTab={activeTab}
              isFlyoutOpen={isSidebarOpen}
              onFlyoutOpenChange={setIsSidebarOpen}
              artifacts={artifacts}
              artifactFolders={artifactFolders}
              activeArtifactId={activeArtifactId}
              recentlyChangedFiles={recentlyChangedFiles}
              isLoadingFiles={isLoadingProjectFiles}
              isLoadingArtifacts={isLoadingProjectArtifacts}
              onProjectSelect={handleProjectSelect}
              onTabChange={setActiveTab}
              onDocumentOpen={handleDocumentOpen}
              onNewProject={handleNewProject}
              onNewSkill={handleNewSkill}
              onSkillSelect={handleSkillSelect}
              onDeleteSkill={handleDeleteSkill}
              onImportSkill={() => setShowImportSkillDialog(true)}
              workflows={workflows}
              activeWorkflowId={activeWorkflow?.id}
              onWorkflowSelect={handleWorkflowSelect}
              onNewWorkflow={handleNewWorkflow}
              onRunWorkflow={handleRunWorkflow}
              onDeleteWorkflow={handleDeleteWorkflow}
              onEditWorkflow={handleEditWorkflowDetails}
              onQuickScheduleWorkflow={handleQuickScheduleWorkflow}
              onOpenWorkflowOptimizer={() => setShowWorkflowOptimizer(true)}

              onDeleteProject={handleDeleteProject}
              onRenameProject={handleRenameProject}
              onAddFileToProject={handleAddFileToProject}
              onDeleteFile={handleDeleteFile}
              onRenameFile={handleRenameFile}
              onArtifactUpdate={handleArtifactsRefresh}
              onImportDocument={handleImportDocument}
              onExportDocument={handleExportDocument}
              onCreatePresentationFromFile={handleCreatePresentationFromFile}
              onConvertFileToArtifact={handleConvertFileToArtifact}
              onShutdown={handleExit}
              isInstallable={isInstallable}
              onInstall={install}
              onDeleteArtifact={async (artifact: Artifact) => {
                const originatingProjectId = artifact.projectId;
                try {
                  const artPath = getArtifactFilePath(artifact);
                  await appApi.deleteArtifact(originatingProjectId, artifact.id, artifact.artifactType);
                  if (activeProjectRef.current?.id === originatingProjectId) {
                    suppressEditorUnmountFlush({ projectId: originatingProjectId, filePath: artPath });
                    setArtifacts(prev => prev.filter(a => a.id !== artifact.id));
                    handleDocumentClose(artPath);
                    setActiveArtifactId(prev => (prev === artifact.id || prev === artPath) ? undefined : prev);
                    window.dispatchEvent(new CustomEvent('productos:project-files-changed', { detail: { projectId: originatingProjectId } }));
                  }
                  toast({ title: 'Deleted', description: `Artifact "${artifact.title}" deleted` });
                } catch (error) {
                  toast({ title: 'Error', description: String(error), variant: 'destructive' });
                }
              }}
              onMoveArtifact={handleMoveArtifact}
              onRenameArtifactFolder={handleRenameArtifactFolder}
              onDeleteArtifactFolder={handleDeleteArtifactFolder}
              onArtifactSelect={(artifact: Artifact) => {
                setActiveArtifactId(artifact.id);
                const fileName = getArtifactFilePath(artifact);
                const doc: Document = {
                  id: fileName,
                  name: fileName,
                  type: 'document',
                  content: artifact.content,
                  confidence: artifact.confidence,
                };
                handleDocumentOpen(doc);
              }}
              onCreateArtifact={async (artifactType: ArtifactType, subfolder = '') => {
                if (!activeProject) {
                  toast({ title: 'No Product Selected', description: 'Please select a product first.', variant: 'destructive' });
                  return;
                }
                setSelectedArtifactTypeToCreate(artifactType);
                setSelectedArtifactSubfolderToCreate(subfolder);
                setShowCreateArtifactDialog(true);
              }}
              onImportArtifact={async (artifactType: ArtifactType) => {
                if (!activeProject) {
                  toast({ title: 'No Product Selected', description: 'Please select a product first.', variant: 'destructive' });
                  return;
                }
                try {
                  const filePath = await runtimeOpen({
                    title: 'Import Artifact',
                    filters: [{ name: 'Documents', extensions: ['md', 'txt', 'docx', 'pdf'] }]
                  });
                  if (!filePath) return;

                  const artifact = await appApi.importArtifact(activeProject.id, artifactType, filePath as string);
                  setArtifacts(prev => [...prev, artifact]);
                  setActiveArtifactId(artifact.id);

                  const fileName = getArtifactFilePath(artifact);
                  const doc: Document = {
                    id: fileName,
                    name: fileName,
                    type: 'document',
                    content: artifact.content,
                    confidence: artifact.confidence,
                  };
                  handleDocumentOpen(doc);
                  toast({ title: 'Artifact Imported', description: `Imported as ${artifactType}.` });
                } catch (e: any) {
                  console.error(e);
                  toast({ title: 'Import Failed', description: e.toString(), variant: 'destructive' });
                }
              }}
              onOpenSettings={() => handleGlobalSettings()}
              onOpenModelsCost={() => handleGlobalSettings('ai')}
              onOpenSettingsUsage={() => handleGlobalSettings('usage')}
            />
          {isSidebarOpen && (
            <div
              className={`w-1 hover:w-1.5 cursor-col-resize hover:bg-primary/30 bg-border/40 h-full shrink-0 select-none z-50 transition-all ${isResizingSidebar ? 'bg-primary/40 w-1.5' : ''}`}
              onMouseDown={handleSidebarResizeStart}
            />
          )}


          {/* Workflow Progress Overlay */}
          <WorkflowProgressOverlay
            isRunning={isWorkflowRunning}
            progress={workflowProgress}
          />

          <MainPanel
            activeProject={activeProject}
            openDocuments={openDocuments}
            activeDocument={activeDocument}
            showChat={showChat}
            onDocumentSelect={handleDocumentOpen}
            onDocumentClose={handleDocumentClose}
            onCloseOthers={handleCloseOthers}
            onCloseRight={handleCloseRight}
            onCloseAll={handleCloseAll}
            onToggleChat={() => setShowChat(!showChat)}
            onTabChange={setActiveTab}
            onCreateProject={handleNewProject}
            onOpenProductSettings={() => handleDocumentOpen(projectSettingsDocument)}
            onArtifactUpdate={handleArtifactsRefresh}
            activeWorkflow={activeWorkflow}
            workflows={workflows}
            artifacts={artifacts}
            projects={projects}
            skills={skills}
            onWorkflowSave={handleSaveWorkflow}
            onWorkflowRun={handleRunWorkflow}
            onNewSkill={handleNewSkill}
            onEditWorkflowDetails={handleEditWorkflowDetails}
            openScheduleNonce={openScheduleNonce}
            onSkillSave={handleSkillSave}
            onProjectCreated={handleProjectCreated}
            onProjectUpdated={handleProjectUpdated}
            theme={resolvedTheme}
            onInstallPandoc={handleInstallPandoc}
            enableAiAutocomplete={globalSettings?.enableAiAutocomplete}
            onSendPrompt={handleSendPrompt}
            isActiveDocTransitioning={isActiveDocTransitioning}
          />
        </div>

        {/* Dialogs */}
        <FileFormDialog
          open={showFileDialog}
          onOpenChange={setShowFileDialog}
          onSubmit={handleFileFormSubmit}
          projectName={activeProject?.name}
          initialPrefix={fileDialogPrefix}
        />

        <input
          ref={artifactImportInputRef}
          type="file"
          accept=".md,text/markdown"
          className="hidden"
          onChange={handleArtifactMarkdownImport}
        />

        <ImportSkillDialog
          open={showImportSkillDialog}
          onOpenChange={setShowImportSkillDialog}
          onImport={handleImportSkill}
        />
        <FindReplaceDialog
          open={showFindDialog}
          onClose={() => setShowFindDialog(false)}
          mode={findMode}
          onFind={handleFindText}
          onReplace={handleReplaceText}
          onNext={handleFindNext}
          onPrevious={handleFindPrevious}
        />
        <FindReplaceDialog
          open={showFindInFilesDialog}
          onClose={() => setShowFindInFilesDialog(false)}
          mode="find"
          onFind={handleFindInFilesSearch}
          onReplace={() => { }}
        />
        <FindReplaceDialog
          open={showReplaceInFilesDialog}
          onClose={() => setShowReplaceInFilesDialog(false)}
          mode="replace"
          onFind={() => { }}
          onReplace={handleReplaceInFilesSearch}
        />

        <CreateArtifactDialog
          open={showCreateArtifactDialog}
          onOpenChange={setShowCreateArtifactDialog}
          artifactType={selectedArtifactTypeToCreate}
          initialSubfolder={selectedArtifactSubfolderToCreate}
          existingFolders={artifactFolders
            .filter(f => f.startsWith(`${getArtifactDirectory(selectedArtifactTypeToCreate)}/`))
            .map(f => f.slice(getArtifactDirectory(selectedArtifactTypeToCreate).length + 1))}
          onSubmit={async (title, subfolder) => {
            const originatingProjectId = activeProjectRef.current?.id;
            if (!originatingProjectId) return;
            const artifactType = selectedArtifactTypeToCreate;
            setShowCreateArtifactDialog(false);
            try {
              const artifact = await appApi.createArtifact(originatingProjectId, artifactType, title, subfolder);
              if (activeProjectRef.current?.id === originatingProjectId) {
                setArtifacts(prev => [...prev, artifact]);
                setActiveArtifactId(artifact.id);
                if (subfolder) {
                  const folders = await appApi.listArtifactFolders(originatingProjectId).catch(() => null);
                  if (folders && activeProjectRef.current?.id === originatingProjectId) {
                    setArtifactFolders(folders);
                  }
                }
                if (activeProjectRef.current?.id === originatingProjectId) {
                  const fileName = getArtifactFilePath(artifact);
                  const doc: Document = {
                    id: fileName,
                    name: fileName,
                    type: 'document',
                    content: artifact.content,
                    confidence: artifact.confidence,
                  };
                  handleDocumentOpen(doc);
                  window.dispatchEvent(new CustomEvent('productos:project-files-changed', { detail: { projectId: originatingProjectId } }));
                }
              }
              toast({ title: 'Artifact Created', description: `Created "${title}"` });
            } catch (e: any) {
              console.error(e);
              toast({ title: 'Failed to create artifact', description: e.toString(), variant: 'destructive' });
            }
          }}
        />

        <WorkflowBuilderDialog
          open={showWorkflowBuilder}
          mode={workflowBuilderMode}
          projects={projects.map(p => ({ id: p.id, name: p.name }))}
          initialProjectId={activeProject?.id}
          initialWorkflow={builderWorkflow}
          onOpenChange={setShowWorkflowBuilder}
          onSubmit={handleWorkflowBuilderSubmit}
        />

        <WorkflowOptimizerDialog
          open={showWorkflowOptimizer}
          onOpenChange={setShowWorkflowOptimizer}
        />

        <WorkflowResultDialog
          open={showWorkflowResult}
          onOpenChange={setShowWorkflowResult}
          execution={workflowResult}
          workflowName={lastWorkflowName}
          onOpenFile={(fileName) => {
            if (activeProject) {
              const doc = { id: fileName, name: fileName, type: 'document', content: '' };
              handleDocumentOpen(doc);
              setShowWorkflowResult(false);
            }
          }}
        />

        <Dialog open={showResearchLog} onOpenChange={setShowResearchLog}>
          <DialogContent aria-describedby="A chronological record of research activities and findings for the current project." className="max-w-4xl h-[85vh] p-0 overflow-hidden border-none bg-transparent shadow-none">
            <DialogHeader className="sr-only">
              <DialogTitle>Research Log</DialogTitle>
            </DialogHeader>
            {activeProject && (
              <ResearchLog 
                projectId={activeProject.id} 
                projectName={activeProject.name} 
                onClose={() => setShowResearchLog(false)} 
                onResumeSession={(messages, chatFile, timestamp) => {
                  setShowChat(true);
                  setShowResearchLog(false);
                  void appApi.emit('chat:load-session', { messages, chatFile, timestamp });
                }}
              />
            )}
          </DialogContent>
        </Dialog>
      </div>
    </div>
  );
}

