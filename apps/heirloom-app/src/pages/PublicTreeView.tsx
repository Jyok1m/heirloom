import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { TreePerson, TreeUnion } from '../components/tree2d/layout';
import { TreeCanvas } from '../components/tree2d/TreeCanvas';
import { displayInitials, displayName, enumLabel } from '../lib/genealogy';
import { DEATH_SYMBOL, icons } from '../lib/icons';
import { useI18n } from '../lib/i18n';
import { useTitle } from '../lib/useTitle';

interface Snapshot {
  id: string;
  name: string;
  persons: TreePerson[];
  unions: TreeUnion[];
}

const noop = () => {};
const noopAsync = async () => {};

const headerButton =
  'pointer-events-auto rounded-full bg-white/85 px-3.5 py-1.5 text-sm font-medium text-stone-600 shadow-sm ring-1 ring-stone-200 backdrop-blur transition hover:bg-white dark:bg-stone-800/85 dark:text-stone-300 dark:ring-stone-700';

const SEX_ACCENT: Record<TreePerson['sex'], string> = {
  MALE: '#5f8a8f',
  FEMALE: '#c0714a',
  NON_BINARY: '#8a7aa8',
};

// Clickable relative chip in the person sheet (navigates the selection).
function PersonChip({
  person,
  onOpen,
}: {
  person: TreePerson;
  onOpen: (id: string) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onOpen(person.id)}
      className="flex items-center gap-2 rounded-full bg-stone-100 py-1 pl-1 pr-3 text-xs font-medium text-stone-600 transition hover:bg-amber-100 hover:text-amber-900 dark:bg-stone-800 dark:text-stone-300 dark:hover:bg-stone-700"
    >
      <span
        className="grid size-6 place-items-center rounded-full text-[9px] font-semibold text-white"
        style={{ backgroundColor: SEX_ACCENT[person.sex] }}
      >
        {displayInitials(person)}
      </span>
      <span className="truncate">{displayName(person) || '—'}</span>
    </button>
  );
}

// Public, unauthenticated read-only view of a shared tree (viewer link).
export function PublicTreeView() {
  const { token = '' } = useParams();
  const { t, lang } = useI18n();
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [status, setStatus] = useState<'loading' | 'ok' | 'invalid'>('loading');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  useTitle(snapshot?.name);

  useEffect(() => {
    let cancelled = false;
    void fetch(`/api/public/trees/${token}`, { credentials: 'include' })
      .then((response) => (response.ok ? response.json() : Promise.reject()))
      .then((data: Snapshot) => {
        if (cancelled) return;
        setSnapshot(data);
        setStatus('ok');
      })
      .catch(() => {
        if (!cancelled) setStatus('invalid');
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  const selected = useMemo(
    () => snapshot?.persons.find((person) => person.id === selectedId) ?? null,
    [snapshot, selectedId],
  );

  // Headline stats + the selected person's immediate family, all derived
  // client-side from the snapshot (the API exposes nothing extra).
  const generations = useMemo(() => {
    if (!snapshot) return 0;
    const parents = new Map<string, string[]>();
    for (const union of snapshot.unions) {
      for (const childId of union.childIds) {
        parents.set(childId, [
          ...(parents.get(childId) ?? []),
          ...union.partnerIds,
        ]);
      }
    }
    const memo = new Map<string, number>();
    const depth = (id: string): number => {
      const cached = memo.get(id);
      if (cached !== undefined) return cached;
      memo.set(id, 0); // cycle guard
      const ps = parents.get(id) ?? [];
      const d = ps.length ? 1 + Math.max(...ps.map(depth)) : 0;
      memo.set(id, d);
      return d;
    };
    let max = 0;
    for (const person of snapshot.persons) max = Math.max(max, depth(person.id));
    return max + 1;
  }, [snapshot]);

  const family = useMemo(() => {
    if (!snapshot || !selected)
      return { parents: [], spouses: [], children: [] } as {
        parents: TreePerson[];
        spouses: TreePerson[];
        children: TreePerson[];
      };
    const byId = new Map(snapshot.persons.map((p) => [p.id, p]));
    const parents: TreePerson[] = [];
    const spouses: TreePerson[] = [];
    const children: TreePerson[] = [];
    for (const union of snapshot.unions) {
      if (union.childIds.includes(selected.id)) {
        for (const id of union.partnerIds) {
          const p = byId.get(id);
          if (p) parents.push(p);
        }
      }
      if (union.partnerIds.includes(selected.id)) {
        for (const id of union.partnerIds) {
          const p = byId.get(id);
          if (p && id !== selected.id) spouses.push(p);
        }
        for (const id of union.childIds) {
          const p = byId.get(id);
          if (p) children.push(p);
        }
      }
    }
    return { parents, spouses, children };
  }, [snapshot, selected]);

  if (status === 'loading') {
    return (
      <div className="grid flex-1 place-items-center py-20">
        <span className="size-8 animate-spin rounded-full border-2 border-amber-500/30 border-t-amber-500" />
      </div>
    );
  }

  if (status === 'invalid' || !snapshot) {
    return (
      <div className="grid flex-1 place-items-center px-6 py-20">
        <div className="max-w-sm text-center">
          <FontAwesomeIcon
            icon={icons.seedling}
            className="mb-3 text-2xl text-stone-400"
          />
          <p className="text-sm leading-relaxed text-stone-500 dark:text-stone-400">
            {t('publicTreeInvalid')}
          </p>
          <Link to="/" className={`${headerButton} mt-4 inline-block`}>
            {t('backHome')}
          </Link>
        </div>
      </div>
    );
  }

  const relativeSection = (
    label: string,
    people: TreePerson[],
  ): React.ReactNode =>
    people.length > 0 ? (
      <div className="mt-4">
        <h3 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-stone-400 dark:text-stone-500">
          {label}
        </h3>
        <div className="flex flex-wrap gap-1.5">
          {people.map((person) => (
            <PersonChip key={person.id} person={person} onOpen={setSelectedId} />
          ))}
        </div>
      </div>
    ) : null;

  return (
    <main className="relative flex-1">
      <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex flex-wrap items-center gap-2 px-4 py-3">
        <Link to="/" className={headerButton}>
          <FontAwesomeIcon icon={icons.arrowLeft} className="sm:mr-1.5" />
          <span className="hidden sm:inline">Heirloom</span>
        </Link>
        <h1 className="font-display text-lg font-semibold text-stone-800 dark:text-stone-100">
          {snapshot.name}
        </h1>
        <span className="rounded-full bg-white/85 px-2.5 py-1 text-xs font-medium text-stone-500 ring-1 ring-stone-200 backdrop-blur dark:bg-stone-800/85 dark:text-stone-400 dark:ring-stone-700">
          <FontAwesomeIcon icon={icons.eye} className="mr-1.5" />
          {t('publicViewBadge')}
        </span>
        <span className="hidden rounded-full bg-white/85 px-2.5 py-1 text-xs font-medium text-stone-500 ring-1 ring-stone-200 backdrop-blur sm:inline dark:bg-stone-800/85 dark:text-stone-400 dark:ring-stone-700">
          <FontAwesomeIcon icon={icons.users} className="mr-1.5" />
          {snapshot.persons.length} {t('personsCount')}
          <span className="mx-1.5 text-stone-300 dark:text-stone-600">·</span>
          <FontAwesomeIcon icon={icons.sitemap} className="mr-1.5" />
          {generations} {t('generationsCount')}
        </span>
      </div>

      <div className="h-[calc(100dvh-3.5rem)] w-full bg-[#faf7f0] bg-[radial-gradient(circle_at_1px_1px,rgba(120,113,108,0.12)_1px,transparent_0)] bg-size-[22px_22px] dark:bg-stone-950 dark:bg-[radial-gradient(circle_at_1px_1px,rgba(255,255,255,0.05)_1px,transparent_0)]">
        {snapshot.persons.length > 0 ? (
          <TreeCanvas
            persons={snapshot.persons}
            unions={snapshot.unions}
            selectedId={selectedId}
            selectedUnionId={null}
            isAdmin={false}
            readOnly
            mediaUrl={(id) => `/api/public/trees/${token}/media/${id}/file`}
            onRemovePersons={noopAsync}
            onSelect={setSelectedId}
            onSelectUnion={noop}
          />
        ) : (
          <div className="grid h-full place-items-center px-6">
            <p className="max-w-sm text-center text-sm leading-relaxed text-stone-500 dark:text-stone-400">
              <FontAwesomeIcon icon={icons.seedling} className="mr-1.5" />
              {t('emptyTree')}
            </p>
          </div>
        )}
      </div>

      {selected && (
        <aside className="absolute z-10 overflow-y-auto bg-white/95 shadow-2xl ring-1 ring-amber-900/10 backdrop-blur dark:bg-stone-900/95 dark:ring-stone-700 max-sm:fixed max-sm:inset-x-0 max-sm:bottom-0 max-sm:z-50 max-sm:max-h-[62dvh] max-sm:rounded-t-3xl max-sm:p-4 max-sm:pb-[max(1rem,env(safe-area-inset-bottom))] sm:bottom-4 sm:right-4 sm:top-16 sm:w-80 sm:max-w-[calc(100vw-2rem)] sm:rounded-3xl sm:p-5">
          <div className="mb-4 flex items-start justify-between gap-2">
            <div className="flex items-center gap-3">
              {selected.photoMediaId ? (
                <img
                  src={`/api/public/trees/${token}/media/${selected.photoMediaId}/file`}
                  alt=""
                  className="size-14 rounded-full object-cover ring-2 ring-amber-500/30"
                />
              ) : (
                <span
                  className="grid size-14 place-items-center rounded-full text-base font-semibold text-white ring-2 ring-amber-500/30"
                  style={{ backgroundColor: SEX_ACCENT[selected.sex] }}
                >
                  {displayInitials(selected)}
                </span>
              )}
              <div>
                <h2 className="font-display text-lg font-semibold leading-tight text-stone-900 dark:text-stone-50">
                  {displayName(selected) || '—'}
                </h2>
                <p className="text-xs text-stone-400 dark:text-stone-500">
                  {enumLabel('sex', selected.sex, lang)}
                  {selected.deceased && (
                    <>
                      <span className="mx-1.5">·</span>
                      <FontAwesomeIcon
                        icon={DEATH_SYMBOL.NEUTRAL}
                        className="mr-1"
                      />
                      {t('deceased')}
                    </>
                  )}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSelectedId(null)}
              aria-label={t('close')}
              className="rounded-lg px-2 py-1 text-sm text-stone-400 hover:bg-stone-100 dark:hover:bg-stone-800"
            >
              <FontAwesomeIcon icon={icons.xmark} />
            </button>
          </div>

          {selected.birthDate && (
            <p className="flex items-center gap-2 rounded-xl bg-stone-50 px-3 py-2 text-sm text-stone-600 dark:bg-stone-800/60 dark:text-stone-300">
              <FontAwesomeIcon
                icon={icons.child}
                className="text-stone-400 dark:text-stone-500"
              />
              {selected.birthDate}
            </p>
          )}

          {relativeSection(t('parentsLabel'), family.parents)}
          {relativeSection(t('spousesLabel'), family.spouses)}
          {relativeSection(t('childrenLabel'), family.children)}
        </aside>
      )}
    </main>
  );
}
