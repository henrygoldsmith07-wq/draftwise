"use client";

import { FileText, ShieldCheck, Settings2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ThemeToggle } from "@/components/draftwise/topbar/ThemeToggle";

interface TopBarProps {
  draftTitle: string;
  savedLabel: string;
  saveError?: string | null;
  documentSaveFailure?: string | null;
  memoryOnlyWarning?: string | null;
  onSaveTitle: (title: string) => void;
  onOpenSettings: () => void;
  onResolveConflict?: () => void;
  hasConflict?: boolean;
  isPrivate?: boolean;
  darkMode: boolean;
  onThemeChange: (dark: boolean) => void;
}

export function TopBar({ 
  draftTitle, 
  savedLabel, 
  saveError,
  documentSaveFailure,
  memoryOnlyWarning,
  onSaveTitle,
  onOpenSettings,
  onResolveConflict,
  hasConflict = false,
  isPrivate = true,
  darkMode,
  onThemeChange,
}: TopBarProps) {
  return (
    <header className="topbar">
      <div className="brand-lockup">
        <div className="brand-mark" aria-hidden="true">
          <span />
        </div>
        <span className="brand-name">draftwise</span>
        {isPrivate && (
          <Badge className="private-badge">
            <ShieldCheck size={12} /> private
          </Badge>
        )}
      </div>
      
      <div className="document-name">
        <FileText size={15} aria-hidden="true" />
        <input 
          aria-label="Document title" 
          value={draftTitle} 
          onChange={(event) => onSaveTitle(event.target.value)}
          onKeyDown={(event) => { 
            if (event.key === "Enter") event.currentTarget.blur(); 
          }} 
        />
        <span 
          className="saved-dot" 
          aria-hidden="true"
          title={saveError || savedLabel} 
          style={{
            backgroundColor: saveError ? 'var(--destructive)' : undefined
          }}
        />
        {/* Announce failures only. Including savedLabel would speak
            "Saving… / Saved locally" on every keystroke burst. The document
            store's own failure and the memory-only storage warning join the
            same region, each once per episode. */}
        <span className="sr-only" role="status" aria-live="polite">{[saveError, documentSaveFailure, memoryOnlyWarning].filter(Boolean).join(" ")}</span>
      </div>
      
      <div className="topbar-actions">
        {hasConflict && onResolveConflict && (
          <Button variant="outline" aria-label="Resolve draft conflict" onClick={onResolveConflict}>
            Resolve conflict
          </Button>
        )}
        <div className="privacy-pill">
          <span className="privacy-dot" />
          Local-first, cloud opt-in
        </div>
        <ThemeToggle darkMode={darkMode} onThemeChange={onThemeChange} />
        <Button variant="ghost" size="icon" aria-label="Open settings" onClick={onOpenSettings}>
          <Settings2 size={17} />
        </Button>
      </div>
    </header>
  );
}
