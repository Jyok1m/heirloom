import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useMutation, useQuery } from '@apollo/client/react';
import { useRef, useState } from 'react';
import type { Sex } from '../../generated/graphql';
import {
  displayName,
  enumLabel,
  NAME_PREFIXES,
  NAME_SUFFIXES,
  SEXES,
} from '../../lib/genealogy';
import { icons } from '../../lib/icons';
import { useI18n, type TranslationKey } from '../../lib/i18n';
import { useNotify } from '../../lib/notify';
import { AddressField } from './AddressField';
import { EventList } from './EventList';
import { MediaList } from './MediaList';
import {
  ADD_CHILD,
  ADD_PARTNER,
  CREATE_PERSON,
  CREATE_UNION,
  DELETE_PERSON,
  PERSON_DETAIL,
  REMOVE_CHILD,
  REMOVE_PARTNER,
  SET_SELF_PERSON,
  UPDATE_PERSON,
  UPDATE_UNION,
} from './operations';
import { fieldClass, Section } from './ui';

const REFETCH = ['PersonDetail', 'TreeCanvas', 'UnionDetail'];

// Male/female accent colours for the relationship buttons
const M = '#5f8a8f';
const F = '#c0714a';

// A field label sitting above its input
const labelClass =
  'flex flex-col gap-1 text-xs font-medium text-stone-500 dark:text-stone-400';

export function PersonPanel({
  personId,
  treeId,
  selfPersonId,
  persons,
  sources,
  isAdmin,
  onError,
  onOpenUnion,
  onOpenPerson,
  onDeleted,
}: {
  personId: string;
  treeId: string;
  selfPersonId: string | null;
  // All tree persons, for the "add an existing person as parent" picker
  persons: { id: string; firstName: string | null; lastName: string | null }[];
  sources: { id: string; title: string }[];
  isAdmin: boolean;
  onError(): void;
  onOpenUnion(id: string): void;
  onOpenPerson(id: string): void;
  onDeleted(): void;
}) {
  const { t, lang } = useI18n();
  const { confirmType } = useNotify();
  const { data } = useQuery(PERSON_DETAIL, { variables: { id: personId } });
  // No refetch: the mutation returns the updated fields, so Apollo's cache
  // updates the card and panel in place (no full-screen reload while typing).
  const [updatePerson] = useMutation(UPDATE_PERSON);
  const [deletePerson] = useMutation(DELETE_PERSON, { refetchQueries: REFETCH });
  const [createPerson] = useMutation(CREATE_PERSON, { refetchQueries: REFETCH });
  const [createUnion] = useMutation(CREATE_UNION, { refetchQueries: REFETCH });
  const [updateUnion] = useMutation(UPDATE_UNION, { refetchQueries: REFETCH });
  const [addPartner] = useMutation(ADD_PARTNER, { refetchQueries: REFETCH });
  const [addChild] = useMutation(ADD_CHILD, { refetchQueries: REFETCH });
  const [removePartner] = useMutation(REMOVE_PARTNER, {
    refetchQueries: REFETCH,
  });
  const [removeChild] = useMutation(REMOVE_CHILD, { refetchQueries: REFETCH });
  const [setSelfPerson] = useMutation(SET_SELF_PERSON, {
    refetchQueries: ['TreeCanvas'],
  });

  const person = data?.person;
  const [form, setForm] = useState<Record<string, string> | null>(null);
  const [relBusy, setRelBusy] = useState(false);
  // Which quick-relative button is expanded into its M/F choice
  const [pendingRel, setPendingRel] = useState<
    'parent' | 'sibling' | 'spouse' | 'child' | null
  >(null);
  const [parentPick, setParentPick] = useState('');
  const [photoBusy, setPhotoBusy] = useState(false);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const pending = useRef<Record<string, string> | null>(null);

  if (!person) {
    return (
      <div className="grid h-24 place-items-center">
        <span className="size-6 animate-spin rounded-full border-2 border-amber-500/30 border-t-amber-500" />
      </div>
    );
  }

  // Initialize the identity form once the person loads / changes
  const current = form ?? {
    firstName: person.firstName ?? '',
    lastName: person.lastName ?? '',
    birthName: person.birthName ?? '',
    namePrefix: person.namePrefix ?? '',
    nameSuffix: person.nameSuffix ?? '',
    nickname: person.nickname ?? '',
    sex: person.sex,
    notes: person.notes ?? '',
    address: person.address ?? '',
    email: person.email ?? '',
    phone: person.phone ?? '',
  };
  const fail = () => onError();

  // Real-time save: a field change persists after a short debounce, and leaving
  // any field (or the panel) flushes the pending change immediately. No button.
  const buildInput = (data: Record<string, string>) => ({
    firstName: data.firstName || null,
    lastName: data.lastName || null,
    birthName: data.birthName || null,
    namePrefix: data.namePrefix || null,
    nameSuffix: data.nameSuffix || null,
    nickname: data.nickname || null,
    sex: data.sex as Sex,
    notes: data.notes || null,
    address: data.address || null,
    email: data.email || null,
    phone: data.phone || null,
  });
  const flush = () => {
    if (saveTimer.current) {
      clearTimeout(saveTimer.current);
      saveTimer.current = undefined;
    }
    const data = pending.current;
    if (!data) return;
    pending.current = null;
    void updatePerson({
      variables: { id: person.id, input: buildInput(data) },
    }).catch(fail);
  };
  const set = (key: string, value: string) => {
    const next = { ...current, [key]: value };
    setForm(next);
    pending.current = next;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(flush, 1500);
  };

  // The person's union events (marriage, separation…) shown on their own life
  // timeline, read-only, opening the union to edit.
  const unionEvents = person.unions.flatMap((u) => {
    const partner = u.partners.find((p) => p.id !== person.id);
    const context = partner
      ? `${t('withPartner')} ${displayName(partner)}`
      : undefined;
    return u.events.map((e) => ({
      id: e.id,
      type: e.type,
      dateValue: e.dateValue,
      dateSort: e.dateSort,
      context,
      onOpen: () => onOpenUnion(u.id),
    }));
  });

  // Profile picture: upload the file (REST), then point the person at it. The
  // media isn't linked in the gallery — it's the dedicated avatar.
  const uploadPhoto = async (file: File) => {
    setPhotoBusy(true);
    try {
      const body = new FormData();
      body.append('file', file);
      body.append('treeId', treeId);
      body.append('title', file.name);
      const response = await fetch('/api/media/upload', {
        method: 'POST',
        credentials: 'include',
        body,
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const created = (await response.json()) as { id: string };
      await updatePerson({
        variables: { id: person.id, input: { photoMediaId: created.id } },
      });
    } catch {
      fail();
    } finally {
      setPhotoBusy(false);
    }
  };

  const removePhoto = () =>
    void updatePerson({
      variables: { id: person.id, input: { photoMediaId: null } },
    }).catch(fail);

  // "C'est moi": link the viewer to this person so cards show kinship to them.
  const isSelf = selfPersonId === person.id;
  const toggleSelf = () =>
    void setSelfPerson({
      variables: { treeId, personId: isSelf ? null : person.id },
    }).catch(fail);

  // The only way to grow the tree: one tap adds a gendered relative, wires the
  // (in)famous union/child links behind the scenes, and opens its card.
  const blankPerson = async (sex: Sex) => {
    const result = await createPerson({ variables: { input: { treeId, sex } } });
    const id = result.data?.createPerson.id;
    if (!id) throw new Error('create failed');
    return id;
  };

  const runRelative = (build: () => Promise<string>) => {
    if (relBusy) return;
    setRelBusy(true);
    build()
      .then((newId) => {
        setPendingRel(null);
        onOpenPerson(newId);
      })
      .catch(fail)
      .finally(() => setRelBusy(false));
  };

  // A parent-union to hang parents/siblings on (created if the person has none).
  const parentUnion = async () => {
    const existing = person.parentUnions[0]?.id;
    if (existing) return existing;
    const union = await createUnion({
      variables: { input: { treeId, type: 'UNKNOWN' } },
    });
    const unionId = union.data!.createUnion.id;
    await addChild({ variables: { input: { unionId, personId: person.id } } });
    return unionId;
  };

  const addParentOf = (sex: Sex) =>
    runRelative(async () => {
      const parentId = await blankPerson(sex);
      await addPartner({ variables: { unionId: await parentUnion(), personId: parentId } });
      return parentId;
    });

  const addSiblingOf = (sex: Sex) =>
    runRelative(async () => {
      const siblingId = await blankPerson(sex);
      await addChild({
        variables: { input: { unionId: await parentUnion(), personId: siblingId } },
      });
      return siblingId;
    });

  const addSpouseOf = (sex: Sex, type: 'MARRIAGE' | 'PARTNERSHIP') =>
    runRelative(async () => {
      const spouseId = await blankPerson(sex);
      // Reuse a single-parent union (so an already-added child is shared) and
      // upgrade its type; otherwise create a fresh one (+ its marriage event).
      const solo = person.unions.find((u) => u.partners.length === 1);
      let unionId = solo?.id;
      if (unionId) {
        await updateUnion({ variables: { id: unionId, input: { type } } });
      } else {
        const union = await createUnion({ variables: { input: { treeId, type } } });
        unionId = union.data!.createUnion.id;
        await addPartner({ variables: { unionId, personId: person.id } });
      }
      await addPartner({ variables: { unionId, personId: spouseId } });
      return spouseId;
    });

  const addChildOf = (sex: Sex) =>
    runRelative(async () => {
      const childId = await blankPerson(sex);
      // Prefer an existing couple so both partners parent the child.
      const couple = person.unions.find((u) => u.partners.length >= 2);
      let unionId = couple?.id ?? person.unions[0]?.id;
      if (!unionId) {
        const union = await createUnion({
          variables: { input: { treeId, type: 'UNKNOWN' } },
        });
        unionId = union.data!.createUnion.id;
        await addPartner({ variables: { unionId, personId: person.id } });
      }
      await addChild({ variables: { input: { unionId, personId: childId } } });
      return childId;
    });

  // A person already has at most two parents.
  const parentUnionRecord = person.parentUnions[0] ?? null;
  const parents = parentUnionRecord?.partners ?? [];
  const twoParents = parents.length >= 2;

  // Four relation buttons; tapping one reveals the M/F choice, which reuses
  // the gendered labels (father/mother, brother/sister…). Union subtleties
  // (partnership, divorce…) are edited afterwards on the union itself.
  const relations: {
    kind: 'parent' | 'sibling' | 'spouse' | 'child';
    key: TranslationKey;
    icon: typeof icons.parent;
    disabled?: boolean;
    maleKey: TranslationKey;
    femaleKey: TranslationKey;
    run: (sex: Sex) => void;
  }[] = [
    {
      kind: 'parent',
      key: 'relParent',
      icon: icons.parent,
      disabled: twoParents,
      maleKey: 'relFather',
      femaleKey: 'relMother',
      run: addParentOf,
    },
    {
      kind: 'sibling',
      key: 'relSibling',
      icon: icons.sibling,
      maleKey: 'relBrother',
      femaleKey: 'relSister',
      run: addSiblingOf,
    },
    {
      kind: 'spouse',
      key: 'relSpouse',
      icon: icons.spouse,
      maleKey: 'relHusband',
      femaleKey: 'relWife',
      run: (sex) => addSpouseOf(sex, 'MARRIAGE'),
    },
    {
      kind: 'child',
      key: 'relChild',
      icon: icons.childRelative,
      maleKey: 'relSon',
      femaleKey: 'relDaughter',
      run: addChildOf,
    },
  ];

  // ------------------------------------------------------------- parentage
  // Editing the filiation of an existing person: remove a wrong parent,
  // attach an existing person as parent, or detach from the parental union.
  const removeParent = (parentId: string) => {
    if (!parentUnionRecord || relBusy) return;
    setRelBusy(true);
    void removePartner({
      variables: { unionId: parentUnionRecord.id, personId: parentId },
    })
      .catch(fail)
      .finally(() => setRelBusy(false));
  };

  const addExistingParent = (parentId: string) => {
    if (relBusy) return;
    setRelBusy(true);
    void (async () => {
      const unionId = await parentUnion();
      await addPartner({ variables: { unionId, personId: parentId } });
    })()
      .catch(fail)
      .finally(() => setRelBusy(false));
  };

  const detachFromParents = () => {
    if (!parentUnionRecord || relBusy) return;
    setRelBusy(true);
    void removeChild({
      variables: { unionId: parentUnionRecord.id, personId: person.id },
    })
      .catch(fail)
      .finally(() => setRelBusy(false));
  };

  const parentCandidates = persons.filter(
    (candidate) =>
      candidate.id !== person.id &&
      !parents.some((parent) => parent.id === candidate.id),
  );

  return (
    <div>
      <div className="mb-4 flex flex-col items-center gap-1.5">
        <button
          type="button"
          disabled={photoBusy}
          onClick={() => photoInputRef.current?.click()}
          aria-label={t('profilePhoto')}
          title={t('profilePhoto')}
          className="group relative size-20 overflow-hidden rounded-full ring-2 ring-amber-500/30 transition hover:ring-amber-500/60 disabled:opacity-60"
        >
          {person.photoMediaId ? (
            <img
              src={`/api/media/${person.photoMediaId}/file`}
              alt=""
              className="size-full object-cover"
            />
          ) : (
            <span className="grid size-full place-items-center bg-amber-100 text-2xl text-amber-700 dark:bg-stone-800 dark:text-amber-300">
              <FontAwesomeIcon icon={icons.user} />
            </span>
          )}
          <span className="absolute inset-x-0 bottom-0 bg-black/45 py-1 text-center text-[11px] text-white opacity-0 transition group-hover:opacity-100">
            <FontAwesomeIcon icon={photoBusy ? icons.seedling : icons.image} />
          </span>
        </button>
        {person.photoMediaId && (
          <button
            type="button"
            onClick={removePhoto}
            className="text-xs text-stone-400 transition hover:text-red-600 dark:hover:text-red-400"
          >
            {t('removePhoto')}
          </button>
        )}
        <button
          type="button"
          onClick={toggleSelf}
          className={`rounded-full px-3 py-1 text-xs font-medium transition ${
            isSelf
              ? 'bg-amber-600 text-white shadow-sm'
              : 'text-amber-700 ring-1 ring-amber-300 hover:bg-amber-50 dark:text-amber-400 dark:ring-amber-500/40 dark:hover:bg-stone-800'
          }`}
        >
          {isSelf ? `✓ ${t('thisIsMe')}` : t('thisIsMe')}
        </button>
        <input
          ref={photoInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void uploadPhoto(file);
            event.target.value = '';
          }}
        />
      </div>

      <div className="flex flex-col gap-2.5" onBlur={flush}>
        <label className={labelClass}>
          {t('firstNamesL')}
          <input
            value={current.firstName}
            onChange={(e) => set('firstName', e.target.value)}
            className={fieldClass}
          />
        </label>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <label className={labelClass}>
            {t('familyNameL')}
            <input
              value={current.lastName}
              onChange={(e) => set('lastName', e.target.value)}
              className={fieldClass}
            />
          </label>
          <label className={labelClass}>
            {t('maidenNameL')}
            <input
              value={current.birthName}
              onChange={(e) => set('birthName', e.target.value)}
              className={fieldClass}
            />
          </label>
        </div>
        <label className={labelClass}>
          {t('sexL')}
          <select
            value={current.sex}
            onChange={(e) => set('sex', e.target.value)}
            className={fieldClass}
          >
            {SEXES.map((value) => (
              <option key={value} value={value}>
                {enumLabel('sex', value, lang)}
              </option>
            ))}
          </select>
        </label>
        <details className="rounded-xl border border-stone-200/70 px-3 py-2 dark:border-stone-700/60">
          <summary className="cursor-pointer select-none text-xs font-medium text-stone-500 marker:text-stone-400 dark:text-stone-400">
            {t('moreInfo')}
          </summary>
          <div className="mt-2 flex flex-col gap-2">
            <input
              placeholder={t('nicknameL')}
              value={current.nickname}
              onChange={(e) => set('nickname', e.target.value)}
              className={fieldClass}
            />
            <div className="flex gap-2">
              <input
                list="name-prefix-options"
                placeholder={t('prefixL')}
                value={current.namePrefix}
                onChange={(e) => set('namePrefix', e.target.value)}
                className={`${fieldClass} flex-1`}
              />
              <input
                list="name-suffix-options"
                placeholder={t('suffixL')}
                value={current.nameSuffix}
                onChange={(e) => set('nameSuffix', e.target.value)}
                className={`${fieldClass} flex-1`}
              />
              <datalist id="name-prefix-options">
                {NAME_PREFIXES.map((value) => (
                  <option key={value} value={value} />
                ))}
              </datalist>
              <datalist id="name-suffix-options">
                {NAME_SUFFIXES.map((value) => (
                  <option key={value} value={value} />
                ))}
              </datalist>
            </div>
            <textarea
              placeholder={t('notesL')}
              rows={2}
              value={current.notes}
              onChange={(e) => set('notes', e.target.value)}
              className={fieldClass}
            />
          </div>
        </details>
        <details className="rounded-xl border border-stone-200/70 px-3 py-2 dark:border-stone-700/60">
          <summary className="cursor-pointer select-none text-xs font-medium text-stone-500 marker:text-stone-400 dark:text-stone-400">
            {t('contactL')}
          </summary>
          <div className="mt-2 flex flex-col gap-2">
            <AddressField
              value={current.address}
              onChange={(v) => set('address', v)}
              placeholder={t('addressL')}
              className={fieldClass}
            />
            <input
              type="email"
              placeholder={t('emailL')}
              value={current.email}
              onChange={(e) => set('email', e.target.value)}
              className={fieldClass}
            />
            <input
              type="tel"
              placeholder={t('phoneL')}
              value={current.phone}
              onChange={(e) => set('phone', e.target.value)}
              className={fieldClass}
            />
          </div>
        </details>
      </div>

      <Section title={t('quickRelatives')}>
        <div className="grid grid-cols-2 gap-2">
          {relations.map(({ kind, key, icon, disabled }) => (
            <button
              key={kind}
              type="button"
              disabled={relBusy || disabled}
              onClick={() =>
                setPendingRel((prev) => (prev === kind ? null : kind))
              }
              className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-sm font-medium transition disabled:opacity-40 ${
                pendingRel === kind
                  ? 'border-amber-500 bg-amber-50 text-amber-800 dark:bg-stone-800 dark:text-amber-300'
                  : 'border-stone-200 text-stone-600 hover:border-amber-300 hover:bg-amber-50 dark:border-stone-700 dark:text-stone-300 dark:hover:bg-stone-800'
              }`}
            >
              <FontAwesomeIcon icon={icon} className="text-stone-400" />
              {t(key)}
            </button>
          ))}
        </div>
        {pendingRel &&
          (() => {
            const rel = relations.find((r) => r.kind === pendingRel)!;
            return (
              <div className="mt-2 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={relBusy}
                  onClick={() => rel.run('MALE')}
                  className="flex items-center justify-center gap-2 rounded-xl border border-stone-200 px-3 py-2 text-sm font-medium text-stone-600 transition hover:border-amber-300 hover:bg-amber-50 disabled:opacity-40 dark:border-stone-700 dark:text-stone-300 dark:hover:bg-stone-800"
                >
                  <FontAwesomeIcon icon={icons.male} style={{ color: M }} />
                  {t(rel.maleKey)}
                </button>
                <button
                  type="button"
                  disabled={relBusy}
                  onClick={() => rel.run('FEMALE')}
                  className="flex items-center justify-center gap-2 rounded-xl border border-stone-200 px-3 py-2 text-sm font-medium text-stone-600 transition hover:border-amber-300 hover:bg-amber-50 disabled:opacity-40 dark:border-stone-700 dark:text-stone-300 dark:hover:bg-stone-800"
                >
                  <FontAwesomeIcon icon={icons.female} style={{ color: F }} />
                  {t(rel.femaleKey)}
                </button>
              </div>
            );
          })()}
      </Section>

      <Section title={t('parentsLabel')}>
        {parents.length > 0 ? (
          <ul className="flex flex-col gap-1.5">
            {parents.map((parent) => (
              <li
                key={parent.id}
                className="flex items-center justify-between gap-2 rounded-xl border border-stone-200 px-3 py-1.5 dark:border-stone-700"
              >
                <button
                  type="button"
                  onClick={() => onOpenPerson(parent.id)}
                  className="min-w-0 flex-1 truncate text-left text-sm font-medium text-stone-600 transition hover:text-amber-700 dark:text-stone-300 dark:hover:text-amber-400"
                >
                  {displayName(parent) || '—'}
                </button>
                <button
                  type="button"
                  disabled={relBusy}
                  onClick={() => removeParent(parent.id)}
                  title={t('removeAction')}
                  aria-label={t('removeAction')}
                  className="rounded-lg px-1.5 py-0.5 text-xs text-stone-400 transition hover:text-red-600 disabled:opacity-40 dark:hover:text-red-400"
                >
                  <FontAwesomeIcon icon={icons.xmark} />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-stone-400 dark:text-stone-500">
            {t('noParentsYet')}
          </p>
        )}
        {!twoParents && parentCandidates.length > 0 && (
          <div className="mt-2 flex gap-2">
            <select
              value={parentPick}
              onChange={(e) => setParentPick(e.target.value)}
              className={`${fieldClass} flex-1`}
            >
              <option value="">{t('addExistingParent')}</option>
              {parentCandidates.map((candidate) => (
                <option key={candidate.id} value={candidate.id}>
                  {displayName(candidate) || '—'}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={relBusy || !parentPick}
              onClick={() => {
                addExistingParent(parentPick);
                setParentPick('');
              }}
              className="rounded-xl border border-stone-200 px-3 py-1.5 text-sm font-medium text-stone-600 transition hover:border-amber-300 hover:bg-amber-50 disabled:opacity-40 dark:border-stone-700 dark:text-stone-300 dark:hover:bg-stone-800"
            >
              <FontAwesomeIcon icon={icons.plus} />
            </button>
          </div>
        )}
        {parentUnionRecord && (
          <button
            type="button"
            disabled={relBusy}
            onClick={detachFromParents}
            className="mt-2 text-xs text-stone-400 transition hover:text-red-600 disabled:opacity-40 dark:hover:text-red-400"
          >
            <FontAwesomeIcon icon={icons.unlink} className="mr-1" />
            {t('detachParents')}
          </button>
        )}
      </Section>

      <EventList
        ownerType="person"
        ownerId={person.id}
        events={person.events as never}
        extraEvents={unionEvents}
        sources={sources}
        isAdmin={isAdmin}
        onChange={() => {}}
        onError={fail}
      />

      <MediaList
        treeId={treeId}
        personId={person.id}
        media={person.media}
        isAdmin={isAdmin}
        onChange={() => {}}
        onError={fail}
      />

      {isAdmin && (
        <button
          type="button"
          onClick={() => {
            void confirmType(t('deleteWord'), {
              danger: true,
              title: t('confirmDelete'),
            }).then((ok) => {
              if (!ok) return;
              // Cancel any queued autosave so it can't fire against the deleted
              // person, then close the panel once the deletion succeeds.
              if (saveTimer.current) clearTimeout(saveTimer.current);
              saveTimer.current = undefined;
              pending.current = null;
              void deletePerson({ variables: { id: person.id } })
                .then(() => onDeleted())
                .catch(fail);
            });
          }}
          className="mt-5 w-full rounded-xl border border-red-200 px-4 py-2 text-sm font-medium text-red-700 transition hover:bg-red-50 dark:border-red-900 dark:text-red-400 dark:hover:bg-red-950"
        >
          {t('deleteAction')}
        </button>
      )}
    </div>
  );
}
