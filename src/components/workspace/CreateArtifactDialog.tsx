import { useState, useEffect } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@/components/ui/select';
import { type ArtifactType } from '@/api/types';

interface CreateArtifactDialogProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    artifactType: ArtifactType;
    initialSubfolder?: string;
    existingFolders?: string[];
    onSubmit: (title: string, subfolder?: string) => void;
}

const TYPE_LABELS: Record<ArtifactType, string> = {
    roadmap: 'Roadmap',
    product_vision: 'Product Vision',
    one_pager: 'One Pager',
    prd: 'PRD',
    initiative: 'Initiative',
    competitive_research: 'Competitive Research',
    user_story: 'User Story',
    insight: 'Insight',
    presentation: 'Presentation',
    pr_faq: 'PR-FAQ',
    blog: 'Blog',
};

const ROOT_FOLDER_VALUE = 'root';
const FOLDER_VALUE_PREFIX = 'folder:';
const encodeFolderValue = (folder: string) => (folder ? `${FOLDER_VALUE_PREFIX}${folder}` : ROOT_FOLDER_VALUE);
const decodeFolderValue = (value: string) =>
    value.startsWith(FOLDER_VALUE_PREFIX) ? value.slice(FOLDER_VALUE_PREFIX.length) : '';

export default function CreateArtifactDialog({
    open,
    onOpenChange,
    artifactType,
    initialSubfolder = '',
    existingFolders = [],
    onSubmit,
}: CreateArtifactDialogProps) {
    const [title, setTitle] = useState('');
    const [subfolder, setSubfolder] = useState(initialSubfolder);

    // Reset form when opened
    useEffect(() => {
        if (open) {
            setTitle('');
            setSubfolder(initialSubfolder || '');
        }
    }, [open, initialSubfolder]);

    const folderOptions = Array.from(
        new Set([...(existingFolders || []), ...(initialSubfolder ? [initialSubfolder] : [])].filter(Boolean))
    ).sort((a, b) => a.localeCompare(b));

    const handleSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        if (!title.trim()) return;
        onSubmit(title.trim(), subfolder || undefined);
        setTitle(''); // Clear title after submit
    };

    const typeLabel = TYPE_LABELS[artifactType] || 'Artifact';

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="sm:max-w-[425px]">
                <DialogHeader>
                    <DialogTitle>Create New {typeLabel}</DialogTitle>
                    <DialogDescription>
                        Give your artifact a title. You can fill out the details in the editor.
                    </DialogDescription>
                </DialogHeader>
                <form onSubmit={handleSubmit} className="space-y-4 pt-4">
                    <div className="space-y-2">
                        <Label htmlFor="artifact-title">Title</Label>
                        <Input
                            id="artifact-title"
                            placeholder="e.g. Findings from Q3 Data"
                            value={title}
                            onChange={(e) => setTitle(e.target.value)}
                            autoFocus
                        />
                    </div>
                    {folderOptions.length > 0 && (
                        <div className="space-y-2">
                            <Label htmlFor="artifact-folder-select">Folder</Label>
                            <Select
                                value={encodeFolderValue(subfolder)}
                                onValueChange={(value) => setSubfolder(decodeFolderValue(value))}
                            >
                                <SelectTrigger id="artifact-folder-select" data-testid="create-artifact-folder-select">
                                    <SelectValue placeholder={`${typeLabel} (Root)`} />
                                </SelectTrigger>
                                <SelectContent>
                                    <SelectItem value={ROOT_FOLDER_VALUE}>{typeLabel} (Root)</SelectItem>
                                    {folderOptions.map((folder) => (
                                        <SelectItem key={folder} value={encodeFolderValue(folder)}>
                                            {folder}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        </div>
                    )}
                    <DialogFooter>
                        <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                            Cancel
                        </Button>
                        <Button type="submit" disabled={!title.trim()}>
                            Create Artifact
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    );
}
