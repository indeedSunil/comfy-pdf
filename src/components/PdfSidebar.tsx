import { useMemo, useState } from 'react';
import { BookOpen, ChevronDown, ChevronRight, Info, Search, X } from 'lucide-react';
import {
  formatFileSize,
  type PdfDocumentMetadata,
  type PdfOutlineItem,
} from '../core/pdfMetadata';

export type SidebarTab = 'chapters' | 'info';

interface PdfSidebarProps {
  isOpen: boolean;
  activeTab: SidebarTab;
  onSelectTab: (tab: SidebarTab) => void;
  onClose: () => void;
  outline: PdfOutlineItem[];
  outlineLoaded: boolean;
  metadata: PdfDocumentMetadata | null;
  currentPage: number;
  onJumpToPage: (pageNumber: number) => void;
}

function countOutlineNodes(items: PdfOutlineItem[]): number {
  let count = 0;
  for (const item of items) {
    count += 1 + countOutlineNodes(item.children);
  }
  return count;
}

function filterOutlineTree(items: PdfOutlineItem[], query: string): PdfOutlineItem[] {
  const q = query.trim().toLowerCase();
  if (!q) return items;
  const out: PdfOutlineItem[] = [];
  for (const item of items) {
    const matchedSelf = item.title.toLowerCase().includes(q);
    const filteredChildren = filterOutlineTree(item.children, q);
    if (matchedSelf || filteredChildren.length > 0) {
      out.push({
        ...item,
        children: matchedSelf ? item.children : filteredChildren,
      });
    }
  }
  return out;
}

function findActiveOutlineId(items: PdfOutlineItem[], currentPage: number): string | null {
  let bestId: string | null = null;
  let bestPage = -1;
  const walk = (nodes: PdfOutlineItem[]) => {
    for (const node of nodes) {
      if (node.pageNumber !== null && node.pageNumber <= currentPage && node.pageNumber >= bestPage) {
        bestPage = node.pageNumber;
        bestId = node.id;
      }
      if (node.children.length > 0) {
        walk(node.children);
      }
    }
  };
  walk(items);
  return bestId;
}

interface OutlineTreeRowsProps {
  items: PdfOutlineItem[];
  depth: number;
  activeId: string | null;
  collapsedIds: Set<string>;
  forceExpand: boolean;
  onToggleCollapse: (id: string) => void;
  onJumpToPage: (pageNumber: number) => void;
}

function OutlineTreeRows({
  items,
  depth,
  activeId,
  collapsedIds,
  forceExpand,
  onToggleCollapse,
  onJumpToPage,
}: OutlineTreeRowsProps) {
  return (
    <>
      {items.map((item) => {
        const hasChildren = item.children.length > 0;
        const isCollapsed = !forceExpand && collapsedIds.has(item.id);
        const isActive = item.id === activeId;
        return (
          <li key={item.id} className="toc-node">
            <div
              className={`toc-row ${isActive ? 'active' : ''}`}
              style={{ paddingLeft: `${8 + depth * 14}px` }}
            >
              {hasChildren ? (
                <button
                  type="button"
                  className="toc-chevron-btn"
                  aria-label={isCollapsed ? 'Expand chapter' : 'Collapse chapter'}
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleCollapse(item.id);
                  }}
                >
                  {isCollapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
                </button>
              ) : (
                <span className="toc-chevron-spacer" aria-hidden="true" />
              )}

              <button
                type="button"
                className="toc-link-btn"
                disabled={item.pageNumber === null}
                title={
                  item.pageNumber !== null ? `${item.title} (Page ${item.pageNumber})` : item.title
                }
                onClick={() => {
                  if (item.pageNumber !== null) {
                    onJumpToPage(item.pageNumber);
                  } else if (hasChildren) {
                    onToggleCollapse(item.id);
                  }
                }}
              >
                <span className="toc-title">{item.title}</span>
                {item.pageNumber !== null && (
                  <span className="toc-page-badge">{item.pageNumber}</span>
                )}
              </button>
            </div>

            {hasChildren && !isCollapsed && (
              <ul className="toc-sublist">
                <OutlineTreeRows
                  items={item.children}
                  depth={depth + 1}
                  activeId={activeId}
                  collapsedIds={collapsedIds}
                  forceExpand={forceExpand}
                  onToggleCollapse={onToggleCollapse}
                  onJumpToPage={onJumpToPage}
                />
              </ul>
            )}
          </li>
        );
      })}
    </>
  );
}

export function PdfSidebar({
  isOpen,
  activeTab,
  onSelectTab,
  onClose,
  outline,
  outlineLoaded,
  metadata,
  currentPage,
  onJumpToPage,
}: PdfSidebarProps) {
  const [filterText, setFilterText] = useState('');
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(() => new Set());

  const totalNodes = useMemo(() => countOutlineNodes(outline), [outline]);
  const visibleOutline = useMemo(
    () => filterOutlineTree(outline, filterText),
    [outline, filterText]
  );
  const activeOutlineId = useMemo(
    () => findActiveOutlineId(outline, currentPage),
    [outline, currentPage]
  );

  if (!isOpen) return null;

  const handleToggleCollapse = (id: string) => {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const metaRows: Array<{ label: string; value: string | null }> = metadata
    ? [
        { label: 'File Name', value: metadata.fileName },
        { label: 'File Size', value: formatFileSize(metadata.fileSizeBytes) },
        { label: 'Pages', value: String(metadata.pageCount) },
        { label: 'Page Size', value: metadata.pageSizeLabel },
        { label: 'Title', value: metadata.title },
        { label: 'Author', value: metadata.author },
        { label: 'Subject', value: metadata.subject },
        { label: 'Keywords', value: metadata.keywords },
        { label: 'PDF Version', value: metadata.pdfVersion ? `PDF ${metadata.pdfVersion}` : null },
        { label: 'Creator', value: metadata.creator },
        { label: 'Producer', value: metadata.producer },
        { label: 'Created', value: metadata.creationDate },
        { label: 'Modified', value: metadata.modificationDate },
        { label: 'Location', value: metadata.filePath },
      ]
    : [];

  return (
    <aside className="pdf-sidebar" aria-label="Chapters and document metadata">
      <div className="sidebar-header">
        <div className="sidebar-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'chapters'}
            className={`sidebar-tab-btn ${activeTab === 'chapters' ? 'active' : ''}`}
            onClick={() => onSelectTab('chapters')}
          >
            <BookOpen size={14} />
            <span>Chapters</span>
            {outline.length > 0 && <span className="sidebar-count">{totalNodes}</span>}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'info'}
            className={`sidebar-tab-btn ${activeTab === 'info' ? 'active' : ''}`}
            onClick={() => onSelectTab('info')}
          >
            <Info size={14} />
            <span>Info</span>
          </button>
        </div>

        <button
          type="button"
          className="sidebar-close-btn"
          onClick={onClose}
          title="Close sidebar (Ctrl+B)"
          aria-label="Close sidebar"
        >
          <X size={14} />
        </button>
      </div>

      {activeTab === 'chapters' && totalNodes >= 8 && (
        <div className="sidebar-search-bar">
          <Search size={13} className="sidebar-search-icon" />
          <input
            type="search"
            className="toc-filter-input"
            placeholder="Filter chapters…"
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            aria-label="Filter chapters"
          />
        </div>
      )}

      <div className="sidebar-content">
        {activeTab === 'chapters' ? (
          !outlineLoaded ? (
            <div className="sidebar-empty">Reading chapters…</div>
          ) : outline.length === 0 ? (
            <div className="sidebar-empty">No chapters or bookmarks embedded in this PDF.</div>
          ) : visibleOutline.length === 0 ? (
            <div className="sidebar-empty">No chapters match &ldquo;{filterText.trim()}&rdquo;.</div>
          ) : (
            <ul className="toc-list">
              <OutlineTreeRows
                items={visibleOutline}
                depth={0}
                activeId={activeOutlineId}
                collapsedIds={collapsedIds}
                forceExpand={filterText.trim().length > 0}
                onToggleCollapse={handleToggleCollapse}
                onJumpToPage={onJumpToPage}
              />
            </ul>
          )
        ) : !metadata ? (
          <div className="sidebar-empty">Reading document metadata…</div>
        ) : (
          <dl className="meta-list">
            {metaRows
              .filter((row): row is { label: string; value: string } => Boolean(row.value))
              .map((row) => (
                <div key={row.label} className="meta-row">
                  <dt className="meta-label">{row.label}</dt>
                  <dd className="meta-value">{row.value}</dd>
                </div>
              ))}
          </dl>
        )}
      </div>
    </aside>
  );
}
