import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { displayInitials, displayName } from '../../lib/genealogy';
import { DEATH_SYMBOL, icons } from '../../lib/icons';
import { useI18n } from '../../lib/i18n';
import { useNotify } from '../../lib/notify';
import {
  CARD_H,
  CARD_W,
  layoutTree,
  type PersonBox,
  type TreePerson,
  type TreeUnion,
} from './layout';

const SEX_ACCENT: Record<TreePerson['sex'], string> = {
  MALE: '#5f8a8f',
  FEMALE: '#c0714a',
  NON_BINARY: '#8a7aa8',
};

const initials = (person: TreePerson): string => displayInitials(person);

const fullName = (person: TreePerson): string => displayName(person) || '—';

interface Transform {
  x: number;
  y: number;
  scale: number;
}

type Interaction =
  | { kind: 'pan'; sx: number; sy: number; ox: number; oy: number; moved: boolean }
  | { kind: 'marquee'; sx: number; sy: number }
  // Two-finger pinch: anchor the world point under the initial midpoint (wx,wy)
  // and scale relative to the initial finger distance.
  | { kind: 'pinch'; startDist: number; startScale: number; wx: number; wy: number };

// One union's fully routed connectors: the couple line, the anchor (dot), and
// the orthogonal child bus (trunk down, horizontal bus, drop per child).
interface UnionRoute {
  union: TreeUnion;
  // Couple line (absent for child-only unions)
  couple?: string;
  // Anchor point: union dot + click target + label position
  ax: number;
  ay: number;
  // Child connector path (trunk + bus + drops), one string for the whole union
  childPath?: string;
}

// Branch collapsing: hiding a union's descendants removes its children, their
// own unions' offspring, and every married-in partner along the way (spouses
// with an ancestry of their own stay visible in their blood branch).
function computeVisible(
  persons: TreePerson[],
  unions: TreeUnion[],
  collapsedIds: Set<string>,
): {
  persons: TreePerson[];
  unions: TreeUnion[];
  hiddenByUnion: Map<string, number>;
} {
  const hasParents = new Set(unions.flatMap((u) => u.childIds));
  const unionsByPartner = new Map<string, TreeUnion[]>();
  for (const union of unions) {
    for (const id of union.partnerIds) {
      unionsByPartner.set(id, [...(unionsByPartner.get(id) ?? []), union]);
    }
  }

  const descendantsOf = (start: string[]): Set<string> => {
    const found = new Set<string>();
    const queue = [...start];
    while (queue.length) {
      const id = queue.pop()!;
      if (found.has(id)) continue;
      found.add(id);
      for (const union of unionsByPartner.get(id) ?? []) {
        queue.push(...union.childIds);
        for (const partner of union.partnerIds) {
          if (partner !== id && !hasParents.has(partner)) queue.push(partner);
        }
      }
    }
    return found;
  };

  const hiddenByUnion = new Map<string, number>();
  const hidden = new Set<string>();
  for (const union of unions) {
    if (!collapsedIds.has(union.id) || union.childIds.length === 0) continue;
    const branch = descendantsOf(union.childIds);
    hiddenByUnion.set(union.id, branch.size);
    for (const id of branch) hidden.add(id);
  }
  if (hidden.size === 0) return { persons, unions, hiddenByUnion };

  const visibleUnions = unions
    .map((union) => ({
      ...union,
      partnerIds: union.partnerIds.filter((id) => !hidden.has(id)),
      childIds: collapsedIds.has(union.id)
        ? []
        : union.childIds.filter((id) => !hidden.has(id)),
    }))
    .filter((union) => union.partnerIds.length + union.childIds.length > 0);
  return {
    persons: persons.filter((p) => !hidden.has(p.id)),
    unions: visibleUnions,
    hiddenByUnion,
  };
}

// Cards never move by hand: the generational layout is the single source of
// truth, so connectors are always short and orthogonal. Couples read as
// [card]──●──[card]; children hang from the dot through a horizontal bus.
function routeUnions(unions: TreeUnion[], boxes: PersonBox[]): UnionRoute[] {
  const boxById = new Map(boxes.map((b) => [b.person.id, b]));
  // Stagger parallel buses feeding the same child row so they don't overlap.
  const busIndex = new Map<number, number>();
  const routes: UnionRoute[] = [];
  for (const union of unions) {
    const partners = union.partnerIds
      .map((id) => boxById.get(id))
      .filter((b): b is PersonBox => !!b);
    const children = union.childIds
      .map((id) => boxById.get(id))
      .filter((b): b is PersonBox => !!b);
    if (partners.length === 0 && children.length === 0) continue;

    let ax = 0;
    let ay = 0;
    let couple: string | undefined;
    if (partners.length >= 2) {
      const [a, b] = [...partners].sort((p, q) => p.x - q.x);
      const cy = a.y + a.h / 2;
      if (a.y === b.y) {
        // Adjacent same-row couple: a short horizontal segment edge-to-edge.
        couple = `M ${a.x + a.w} ${cy} L ${b.x} ${cy}`;
        ax = (a.x + a.w + b.x) / 2;
        ay = cy;
      } else {
        // Cross-generation couple (both have ancestry): orthogonal elbow.
        const [hi, lo] = a.y < b.y ? [a, b] : [b, a];
        const midY = (hi.y + hi.h + lo.y) / 2;
        couple = `M ${hi.x + hi.w / 2} ${hi.y + hi.h} V ${midY} H ${
          lo.x + lo.w / 2
        } V ${lo.y}`;
        ax = (hi.x + lo.x + hi.w) / 2;
        ay = midY;
      }
    } else if (partners.length === 1) {
      // Single parent: hang the dot just below the card.
      const p = partners[0];
      ax = p.x + p.w / 2;
      ay = p.y + p.h + 14;
      couple = `M ${ax} ${p.y + p.h} V ${ay}`;
    } else {
      // Orphan union (children only): float the anchor above the children.
      ax = children.reduce((s, c) => s + c.x + c.w / 2, 0) / children.length;
      ay = Math.min(...children.map((c) => c.y)) - 40;
    }

    let childPath: string | undefined;
    if (children.length > 0) {
      const childTop = Math.min(...children.map((c) => c.y));
      const idx = busIndex.get(childTop) ?? 0;
      busIndex.set(childTop, idx + 1);
      const busY = Math.max(ay + 12, childTop - 24 - (idx % 4) * 11);
      const xs = children.map((c) => c.x + c.w / 2);
      const left = Math.min(ax, ...xs);
      const right = Math.max(ax, ...xs);
      const parts = [`M ${ax} ${ay} V ${busY}`, `M ${left} ${busY} H ${right}`];
      for (const x of xs) parts.push(`M ${x} ${busY} V ${childTop}`);
      childPath = parts.join(' ');
    }

    routes.push({ union, couple, ax, ay, childPath });
  }
  return routes;
}

export function TreeCanvas({
  persons,
  unions,
  selectedId,
  selectedUnionId,
  onSelect,
  onSelectUnion,
  isAdmin,
  onRemovePersons,
  readOnly = false,
  mediaUrl = (id: string) => `/api/media/${id}/file`,
  kinship,
  selfId = null,
  focusId = null,
  treeId,
}: {
  persons: TreePerson[];
  unions: TreeUnion[];
  selectedId: string | null;
  selectedUnionId: string | null;
  onSelect: (id: string | null) => void;
  onSelectUnion: (id: string) => void;
  isAdmin: boolean;
  onRemovePersons: (ids: string[]) => Promise<void>;
  // Public share view: pan/zoom + tap-to-inspect only, no editing gestures.
  readOnly?: boolean;
  // Builds a profile-picture URL from a media id (differs on the public view).
  mediaUrl?: (mediaId: string) => string;
  // Localised kinship label per person id, relative to the viewer ("moi").
  kinship?: Map<string, string>;
  selfId?: string | null;
  // Person the initial view centres on at a readable zoom (fit-all on a large
  // family shrinks every card to an unreadable speck).
  focusId?: string | null;
  // Persists collapsed branches per tree in the browser.
  treeId?: string;
}) {
  const { t } = useI18n();
  const { confirm } = useNotify();

  // Collapsed unions (their descendants are hidden from the layout).
  const collapseKey = treeId ? `heirloom-collapsed-${treeId}` : null;
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(() => {
    try {
      const raw = collapseKey && localStorage.getItem(collapseKey);
      if (raw) return new Set(JSON.parse(raw) as string[]);
    } catch {
      /* corrupt entry: start expanded */
    }
    return new Set();
  });
  const toggleCollapsed = (unionId: string) => {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(unionId)) next.delete(unionId);
      else next.add(unionId);
      if (collapseKey) localStorage.setItem(collapseKey, JSON.stringify([...next]));
      return next;
    });
  };

  const visible = useMemo(
    () => computeVisible(persons, unions, collapsedIds),
    [persons, unions, collapsedIds],
  );
  const childCountByUnion = useMemo(
    () => new Map(unions.map((u) => [u.id, u.childIds.length])),
    [unions],
  );
  const layout = useMemo(
    () => layoutTree(visible.persons, visible.unions),
    [visible],
  );
  const routes = useMemo(
    () => routeUnions(visible.unions, layout.boxes),
    [visible.unions, layout.boxes],
  );

  const viewportRef = useRef<HTMLDivElement>(null);
  const [transform, setTransform] = useState<Transform>({ x: 0, y: 0, scale: 1 });
  const [mode, setMode] = useState<'pan' | 'select'>('pan');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [marquee, setMarquee] = useState<{
    x: number;
    y: number;
    w: number;
    h: number;
  } | null>(null);
  const [removing, setRemoving] = useState(false);
  // Photo ids whose image failed to load (missing file / non-image): fall back
  // to the initials avatar instead of a broken-image glyph.
  const [failedPhotos, setFailedPhotos] = useState<Set<string>>(new Set());
  const interaction = useRef<Interaction | null>(null);
  // Active pointers on the viewport (for pan + pinch-zoom).
  const pointers = useRef<Map<number, { x: number; y: number }>>(new Map());
  // Card a gesture started on — a press that never pans is a tap-to-select,
  // whether it landed on the background or on a card. All gestures (mouse,
  // touch, pen) are owned by the viewport: cards are inert, so panning works
  // identically wherever the pointer starts.
  const pressedCardId = useRef<string | null>(null);
  const [fitted, setFitted] = useState(false);

  const fit = useCallback(() => {
    const el = viewportRef.current;
    if (!el) return;
    const { minX, minY, maxX, maxY } = layout.bounds;
    const w = maxX - minX;
    const h = maxY - minY;
    if (w <= 0 || h <= 0) return;
    const scale = Math.min(1.1, (el.clientWidth - 40) / w, (el.clientHeight - 40) / h);
    setTransform({
      scale,
      x: (el.clientWidth - w * scale) / 2 - minX * scale,
      y: (el.clientHeight - h * scale) / 2 - minY * scale,
    });
  }, [layout.bounds]);

  // Centre the viewport on one person's card at a readable zoom.
  const centerOn = useCallback(
    (personId: string) => {
      const el = viewportRef.current;
      const box = layout.boxes.find((b) => b.person.id === personId);
      if (!el || !box) return false;
      const scale = 1;
      setTransform({
        scale,
        x: el.clientWidth / 2 - (box.x + box.w / 2) * scale,
        y: el.clientHeight / 2 - (box.y + box.h / 2) * scale,
      });
      return true;
    },
    [layout.boxes],
  );

  // Initial view: centre on the focus person ("me") at 1:1 — on a big family
  // that's readable where fit-all is not. Fall back to fit when there is no
  // focus person (or they are inside a collapsed branch).
  useEffect(() => {
    if (fitted || layout.boxes.length === 0) return;
    if (!focusId || !centerOn(focusId)) fit();
    setFitted(true);
  }, [centerOn, fit, fitted, focusId, layout.boxes.length]);

  // Wheel = zoom the canvas only. React attaches onWheel as passive, so
  // preventDefault() there is ignored and the page scrolls — bind natively.
  // Same for touchmove: some mobile browsers ignore touch-action mid-gesture
  // (notably when the finger crosses child elements) and hand the move to
  // native scrolling, which freezes the pan — kill it at the source.
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = el.getBoundingClientRect();
      const px = event.clientX - rect.left;
      const py = event.clientY - rect.top;
      setTransform((tr) => {
        const factor = event.deltaY < 0 ? 1.12 : 1 / 1.12;
        const scale = Math.min(2.4, Math.max(0.15, tr.scale * factor));
        const k = scale / tr.scale;
        return { scale, x: px - (px - tr.x) * k, y: py - (py - tr.y) * k };
      });
    };
    const touchmove = (event: TouchEvent) => event.preventDefault();
    el.addEventListener('wheel', wheel, { passive: false });
    el.addEventListener('touchmove', touchmove, { passive: false });
    return () => {
      el.removeEventListener('wheel', wheel);
      el.removeEventListener('touchmove', touchmove);
    };
  }, []);

  // --- viewport interactions (pan / pinch / marquee / tap-select) ---
  const onPointerDown = (event: React.PointerEvent) => {
    const el = viewportRef.current;
    if (!el) return;
    // Which card (if any) this gesture began on: a motionless press selects it.
    pressedCardId.current =
      (event.target as HTMLElement | null)
        ?.closest?.('[data-person-id]')
        ?.getAttribute('data-person-id') ?? null;
    const rect = el.getBoundingClientRect();
    const sx = event.clientX - rect.left;
    const sy = event.clientY - rect.top;
    pointers.current.set(event.pointerId, { x: sx, y: sy });
    try {
      el.setPointerCapture(event.pointerId);
    } catch {
      /* no active pointer (synthetic event) */
    }

    // Second finger → pinch-zoom (overrides any pan/marquee).
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2;
      setMarquee(null);
      interaction.current = {
        kind: 'pinch',
        startDist: Math.hypot(a.x - b.x, a.y - b.y) || 1,
        startScale: transform.scale,
        wx: (mx - transform.x) / transform.scale,
        wy: (my - transform.y) / transform.scale,
      };
      return;
    }

    if (!readOnly && (mode === 'select' || event.shiftKey)) {
      interaction.current = { kind: 'marquee', sx, sy };
      setMarquee({ x: sx, y: sy, w: 0, h: 0 });
    } else {
      interaction.current = {
        kind: 'pan',
        sx: event.clientX,
        sy: event.clientY,
        ox: transform.x,
        oy: transform.y,
        moved: false,
      };
    }
  };

  const onPointerMove = (event: React.PointerEvent) => {
    const el = viewportRef.current;
    if (el && pointers.current.has(event.pointerId)) {
      const rect = el.getBoundingClientRect();
      pointers.current.set(event.pointerId, {
        x: event.clientX - rect.left,
        y: event.clientY - rect.top,
      });
    }
    const it = interaction.current;
    if (!it) return;
    if (it.kind === 'pinch') {
      if (pointers.current.size < 2) return;
      const [a, b] = [...pointers.current.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2;
      const scale = Math.min(2.4, Math.max(0.15, it.startScale * (dist / it.startDist)));
      setTransform({ scale, x: mx - it.wx * scale, y: my - it.wy * scale });
    } else if (it.kind === 'pan') {
      const dx = event.clientX - it.sx;
      const dy = event.clientY - it.sy;
      if (Math.hypot(dx, dy) > 3) it.moved = true;
      setTransform((tr) => ({ ...tr, x: it.ox + dx, y: it.oy + dy }));
    } else if (it.kind === 'marquee') {
      const rect = viewportRef.current!.getBoundingClientRect();
      const cx = event.clientX - rect.left;
      const cy = event.clientY - rect.top;
      setMarquee({
        x: Math.min(it.sx, cx),
        y: Math.min(it.sy, cy),
        w: Math.abs(cx - it.sx),
        h: Math.abs(cy - it.sy),
      });
    }
  };

  const onPointerUp = (event: React.PointerEvent) => {
    pointers.current.delete(event.pointerId);
    const it = interaction.current;
    // Keep pinch alive until fewer than two fingers remain; don't fall through
    // to the marquee/pan/tap logic below.
    if (it?.kind === 'pinch') {
      if (pointers.current.size < 2) interaction.current = null;
      return;
    }
    interaction.current = null;
    if (it?.kind === 'marquee') {
      const m = marquee;
      setMarquee(null);
      if (m && (m.w > 4 || m.h > 4)) {
        const ax = (m.x - transform.x) / transform.scale;
        const ay = (m.y - transform.y) / transform.scale;
        const bx = (m.x + m.w - transform.x) / transform.scale;
        const by = (m.y + m.h - transform.y) / transform.scale;
        const sel = new Set<string>();
        for (const box of layout.boxes) {
          const cx = box.x + box.w / 2;
          const cy = box.y + box.h / 2;
          if (cx >= ax && cx <= bx && cy >= ay && cy <= by) sel.add(box.person.id);
        }
        setSelectedIds(sel);
        onSelect(null);
      } else {
        setSelectedIds(new Set());
        onSelect(null);
      }
    } else if (it?.kind === 'pan' && !it.moved) {
      // A tap that didn't pan: select the card it landed on, else clear.
      setSelectedIds(new Set());
      onSelect(pressedCardId.current);
    }
  };

  const onPointerCancel = (event: React.PointerEvent) => {
    pointers.current.delete(event.pointerId);
    if (pointers.current.size === 0) interaction.current = null;
  };

  const removeSelected = () => {
    const ids = [...selectedIds];
    if (!ids.length) return;
    void confirm(
      t('confirmRemoveSelected').replace('{n}', String(ids.length)),
      { danger: true },
    ).then(async (ok) => {
      if (!ok) return;
      setRemoving(true);
      try {
        await onRemovePersons(ids);
        setSelectedIds(new Set());
      } finally {
        setRemoving(false);
      }
    });
  };

  const toolButton = (active: boolean) =>
    `grid size-8 place-items-center rounded-full text-sm transition ${
      active
        ? 'bg-amber-600 text-white'
        : 'text-stone-500 hover:bg-stone-100 dark:text-stone-300 dark:hover:bg-stone-700'
    }`;

  return (
    <div
      ref={viewportRef}
      className={`relative h-full w-full touch-none select-none overflow-hidden ${
        mode === 'select' ? 'cursor-crosshair' : 'cursor-grab active:cursor-grabbing'
      }`}
      // Guaranteed non-selection for the whole canvas: on iOS a touch drag over
      // the cards otherwise starts a text selection that kills the gesture.
      style={{
        userSelect: 'none',
        WebkitUserSelect: 'none',
        WebkitTouchCallout: 'none',
      }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
    >
      <div
        className="absolute left-0 top-0 origin-top-left"
        style={{
          transform: `translate(${transform.x}px, ${transform.y}px) scale(${transform.scale})`,
          width: layout.width,
          height: layout.height,
        }}
      >
        <svg
          className="pointer-events-none absolute left-0 top-0 overflow-visible"
          width={layout.width}
          height={layout.height}
        >
          {/* Parent → children: orthogonal trunk + bus + drops */}
          {routes.map(({ union, childPath }) =>
            childPath ? (
              <path
                key={`c-${union.id}`}
                d={childPath}
                fill="none"
                className="stroke-stone-300 dark:stroke-stone-600"
                strokeWidth={2}
                strokeLinecap="round"
              />
            ) : null,
          )}
          {/* Couple lines: marriage = solid; civil union / partnership =
              dashed; a dissolved union is greyed with a double-slash mark. */}
          {routes.map(({ union, couple, ax, ay }) => {
            if (!couple) return null;
            const dashed =
              union.type === 'CIVIL_UNION' || union.type === 'PARTNERSHIP';
            return (
              <g key={`p-${union.id}`}>
                <path
                  d={couple}
                  fill="none"
                  className={
                    union.dissolved
                      ? 'stroke-stone-300 dark:stroke-stone-600'
                      : 'stroke-amber-400/80 dark:stroke-amber-600/70'
                  }
                  strokeWidth={2.5}
                  strokeDasharray={dashed ? '6 5' : undefined}
                />
                {union.dissolved && (
                  <g
                    className="stroke-stone-400 dark:stroke-stone-500"
                    strokeWidth={2}
                    strokeLinecap="round"
                  >
                    <line x1={ax - 7} y1={ay + 6} x2={ax - 1} y2={ay - 6} />
                    <line x1={ax + 1} y1={ay + 6} x2={ax + 7} y2={ay - 6} />
                  </g>
                )}
              </g>
            );
          })}
          {routes.map(({ union, ax, ay }) => {
            if (union.partnerIds.length < 1) return null;
            const year = union.date?.match(/\d{4}/)?.[0];
            return (
              <g key={union.id}>
                <circle
                  cx={ax}
                  cy={ay}
                  r={union.id === selectedUnionId ? 8 : 5}
                  className={
                    union.id === selectedUnionId
                      ? 'fill-amber-500 stroke-amber-300'
                      : union.dissolved
                        ? 'fill-stone-400'
                        : 'fill-amber-500'
                  }
                  strokeWidth={3}
                />
                {year && (
                  <text
                    x={ax}
                    y={ay + 18}
                    textAnchor="middle"
                    className="fill-stone-400 dark:fill-stone-500"
                    style={{ fontSize: 11, fontWeight: 600 }}
                  >
                    {year}
                  </text>
                )}
              </g>
            );
          })}
        </svg>

        {routes.map(({ union, ax, ay }) =>
          union.partnerIds.length >= 1 ? (
            <button
              type="button"
              key={union.id}
              aria-label="union"
              onPointerDown={(event) => event.stopPropagation()}
              onClick={(event) => {
                event.stopPropagation();
                onSelectUnion(union.id);
              }}
              style={{ left: ax - 12, top: ay - 12, width: 24, height: 24 }}
              className="absolute rounded-full"
            />
          ) : null,
        )}

        {/* Collapse / expand a branch: chip under the union dot. Collapsed
            shows how many descendants are hidden. */}
        {routes.map(({ union, ax, ay }) => {
          if ((childCountByUnion.get(union.id) ?? 0) === 0) return null;
          if (union.partnerIds.length < 1) return null;
          const isCollapsed = collapsedIds.has(union.id);
          const hiddenCount = visible.hiddenByUnion.get(union.id) ?? 0;
          const label = isCollapsed ? `+${hiddenCount}` : '−';
          const title = isCollapsed ? t('expandBranch') : t('collapseBranch');
          return (
            <button
              type="button"
              key={`col-${union.id}`}
              title={title}
              aria-label={title}
              onPointerDown={(event) => event.stopPropagation()}
              onClick={(event) => {
                event.stopPropagation();
                toggleCollapsed(union.id);
              }}
              style={{
                left: ax,
                top: ay + (union.date ? 24 : 10),
                transform: 'translateX(-50%)',
              }}
              className={`absolute z-10 rounded-full px-1.5 text-[10px] font-bold leading-4 shadow-sm ring-1 transition ${
                isCollapsed
                  ? 'bg-amber-500 text-white ring-amber-400 hover:bg-amber-400'
                  : 'bg-white text-stone-500 ring-stone-300 hover:bg-amber-50 hover:text-amber-700 dark:bg-stone-800 dark:text-stone-400 dark:ring-stone-600'
              }`}
            >
              {label}
            </button>
          );
        })}

        {layout.boxes.map(({ person, x, y }) => {
          const isSingle = person.id === selectedId;
          const inMarquee = selectedIds.has(person.id);
          return (
            <div
              key={person.id}
              role="button"
              tabIndex={0}
              data-person-id={person.id}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  onSelect(person.id);
                }
              }}
              style={{
                left: x,
                top: y,
                width: CARD_W,
                height: CARD_H,
                WebkitTouchCallout: 'none',
              }}
              className={`absolute flex touch-none select-none items-center gap-3 rounded-2xl border bg-white px-3 text-left shadow-sm transition-colors dark:bg-stone-800 ${
                isSingle
                  ? 'border-amber-500 ring-2 ring-amber-500/40'
                  : inMarquee
                    ? 'border-amber-400 bg-amber-50 ring-2 ring-amber-400/50 dark:bg-amber-950/40'
                    : 'border-stone-200 hover:border-amber-300 dark:border-stone-700'
              }`}
            >
              <span className="relative shrink-0">
                {person.photoMediaId &&
                !failedPhotos.has(person.photoMediaId) ? (
                  <img
                    src={mediaUrl(person.photoMediaId)}
                    alt=""
                    draggable={false}
                    onError={() =>
                      setFailedPhotos((prev) =>
                        new Set(prev).add(person.photoMediaId!),
                      )
                    }
                    className="size-9 rounded-full object-cover"
                  />
                ) : (
                  <span
                    className="grid size-9 place-items-center rounded-full text-xs font-semibold text-white"
                    style={{ backgroundColor: SEX_ACCENT[person.sex] }}
                  >
                    {initials(person)}
                  </span>
                )}
                {person.deceased && (
                  <span
                    title={t('deceased')}
                    aria-label={t('deceased')}
                    className="absolute -bottom-0.5 -right-0.5 grid size-4 place-items-center rounded-full bg-white text-stone-500 ring-1 ring-stone-200 dark:bg-stone-800 dark:text-stone-300 dark:ring-stone-600"
                  >
                    <FontAwesomeIcon
                      icon={DEATH_SYMBOL.NEUTRAL}
                      className="text-[8px]"
                    />
                  </span>
                )}
              </span>
              {(() => {
                const kin = kinship?.get(person.id);
                const isSelf = person.id === selfId;
                return (
                  <span className="min-w-0 flex-1">
                    <span
                      className={`${kin ? 'line-clamp-1' : 'line-clamp-2'} text-sm font-medium leading-tight text-stone-800 dark:text-stone-100`}
                    >
                      {fullName(person)}
                    </span>
                    <span className="flex items-center gap-1.5 text-[11px] text-stone-400 dark:text-stone-500">
                      <FontAwesomeIcon
                        icon={
                          person.sex === 'MALE'
                            ? icons.male
                            : person.sex === 'FEMALE'
                              ? icons.female
                              : icons.genderless
                        }
                      />
                      {person.birthDate && (
                        <span className="truncate">{person.birthDate}</span>
                      )}
                    </span>
                    {kin && (
                      <span
                        title={kin}
                        className={`block truncate text-[11px] font-semibold ${
                          isSelf
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-amber-700/75 dark:text-amber-500/75'
                        }`}
                      >
                        {kin}
                      </span>
                    )}
                  </span>
                );
              })()}
            </div>
          );
        })}
      </div>

      {marquee && (
        <div
          className="pointer-events-none absolute z-10 rounded border-2 border-amber-400 bg-amber-400/10"
          style={{
            left: marquee.x,
            top: marquee.y,
            width: marquee.w,
            height: marquee.h,
          }}
        />
      )}

      {/* Toolbar */}
      <div
        onPointerDown={(event) => event.stopPropagation()}
        className="absolute bottom-4 left-4 z-20 flex items-center gap-1 rounded-full bg-white/90 p-1 shadow-sm ring-1 ring-stone-200 backdrop-blur dark:bg-stone-800/90 dark:ring-stone-700"
      >
        <button
          type="button"
          onClick={() => setMode('pan')}
          className={toolButton(mode === 'pan')}
          title={t('panMode')}
          aria-label={t('panMode')}
        >
          <FontAwesomeIcon icon={icons.pan} />
        </button>
        {!readOnly && (
          <button
            type="button"
            onClick={() => setMode('select')}
            className={toolButton(mode === 'select')}
            title={t('selectMode')}
            aria-label={t('selectMode')}
          >
            <FontAwesomeIcon icon={icons.marquee} />
          </button>
        )}
        {focusId && (
          <button
            type="button"
            onClick={() => centerOn(focusId)}
            className={toolButton(false)}
            title={t('centerOnMe')}
            aria-label={t('centerOnMe')}
          >
            <FontAwesomeIcon icon={icons.user} />
          </button>
        )}
        <button
          type="button"
          onClick={fit}
          className={toolButton(false)}
          title={t('recenter')}
          aria-label={t('recenter')}
        >
          <FontAwesomeIcon icon={icons.expand} />
        </button>
      </div>

      {/* Bulk action bar */}
      {selectedIds.size > 0 && (
        <div
          onPointerDown={(event) => event.stopPropagation()}
          className="absolute bottom-4 left-1/2 z-20 flex -translate-x-1/2 items-center gap-3 rounded-full bg-white/95 px-4 py-2 text-sm shadow-lg ring-1 ring-stone-200 backdrop-blur dark:bg-stone-800/95 dark:ring-stone-700"
        >
          <span className="font-medium text-stone-700 dark:text-stone-200">
            {selectedIds.size} {t('selectedCount')}
          </span>
          <button
            type="button"
            onClick={() => setSelectedIds(new Set())}
            className="text-stone-500 transition hover:text-stone-800 dark:text-stone-400 dark:hover:text-stone-100"
          >
            {t('deselect')}
          </button>
          {isAdmin && (
            <button
              type="button"
              disabled={removing}
              onClick={removeSelected}
              className="font-medium text-red-600 transition hover:text-red-700 disabled:opacity-50 dark:text-red-400"
            >
              <FontAwesomeIcon icon={icons.trash} className="mr-1" />
              {t('removeSelected')}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
