import { useState } from 'react';
import { BulkButton } from '../BulkDialog';
import { newId, useCms } from '../store';
import { Btn, confirmDelete, Field, FormModal, PageHeader, Row, SearchList, useToast } from '../ui';

const actFields: Field[] = [
  { key: 'code', label: 'Code (e.g. BNS)', half: true, required: true },
  { key: 'year', label: 'Year', type: 'number', half: true },
  { key: 'title', label: 'Title', required: true },
  { key: 'subtitle', label: 'Subtitle' },
  { key: 'kind', label: 'Kind (e.g. Criminal law)', half: true },
  { key: 'replaces', label: 'Replaces (e.g. IPC, 1860)', half: true },
];

const sectionFields: Field[] = [
  { key: 'number', label: 'Section number', half: true, required: true },
  { key: 'part', label: 'Part / chapter', half: true },
  { key: 'title', label: 'Title', required: true },
  { key: 'plain', label: 'Plain-language summary', type: 'area' },
  { key: 'text', label: 'Full text', type: 'area' },
  { key: 'oldRef', label: 'Old reference (e.g. IPC 302)', half: true },
  { key: 'keywords', label: 'Keywords (comma separated)', type: 'list', half: true },
  { key: 'example', label: 'Example', type: 'area' },
];

export function LawsScreen() {
  const { doc, update } = useCms();
  const toast = useToast();
  const [actId, setActId] = useState<string | null>(null);
  const [editAct, setEditAct] = useState<{ index: number; v: any } | null>(null);
  const [editSec, setEditSec] = useState<{ index: number; v: any } | null>(null);
  const acts: any[] = doc.acts;
  const actIndex = acts.findIndex((a) => a.id === actId);
  const act = actIndex >= 0 ? acts[actIndex] : null;

  if (act) {
    const saveSection = (v: any) => {
      if (editSec!.index < 0 && act.sections.some((s: any) => s.number === v.number.trim())) return toast(`Section ${v.number} already exists in ${act.code}`);
      update((d) => {
        const a = d.acts[actIndex];
        const s = { ...v, id: v.id || `${a.id}-${v.number.trim()}`, number: v.number.trim() };
        if (editSec!.index >= 0) a.sections[editSec!.index] = s;
        else a.sections.unshift(s);
      });
      setEditSec(null);
    };
    return (
      <div>
        <p>
          <a href="#" onClick={(e) => (e.preventDefault(), setActId(null))}>← All acts</a>
        </p>
        <PageHeader
          title={`${act.code} · ${act.title}`}
          subtitle={`${act.sections.length} sections · ${act.kind}, ${act.year}${act.replaces ? ` · replaces ${act.replaces}` : ''}`}
          actions={
            <>
              <BulkButton kind="laws" />
              <Btn onClick={() => setEditSec({ index: -1, v: { id: '', number: '', part: '', title: '', plain: '', text: '', oldRef: '', example: '', keywords: [] } })}>Add section</Btn>
            </>
          }
        />
        <SearchList<any>
          items={act.sections}
          hint="Search sections"
          text={(s) => `${s.number} ${s.title} ${s.plain} ${s.oldRef}`}
          render={(s, index) => (
            <Row
              key={s.id}
              badges={<span className="pill">Sec. {s.number}</span>}
              title={s.title}
              subtitle={s.plain}
              onEdit={() => setEditSec({ index, v: structuredClone(s) })}
              onDelete={() => {
                if (confirmDelete(`section ${s.number}`)) update((d) => void d.acts[actIndex].sections.splice(index, 1));
              }}
            />
          )}
        />
        {editSec && <FormModal title={editSec.index >= 0 ? 'Edit section' : 'Add section'} fields={sectionFields} initial={editSec.v} onSave={saveSection} onClose={() => setEditSec(null)} />}
      </div>
    );
  }

  const saveAct = (v: any) => {
    update((d) => {
      const a = { ...v, sections: v.sections ?? [] };
      if (editAct!.index >= 0) d.acts[editAct!.index] = a;
      else d.acts.unshift(a);
    });
    setEditAct(null);
  };

  return (
    <div>
      <PageHeader
        title="Laws library"
        subtitle={`${acts.length} acts and ${acts.reduce((n, a) => n + a.sections.length, 0)} sections in plain language.`}
        actions={<Btn onClick={() => setEditAct({ index: -1, v: { id: newId('act'), code: '', title: '', subtitle: '', year: new Date().getFullYear(), replaces: '', kind: '', sections: [] } })}>Add act</Btn>}
      />
      <SearchList<any>
        items={acts}
        hint="Search acts"
        text={(a) => `${a.code} ${a.title} ${a.subtitle}`}
        render={(a, index) => (
          <Row
            key={a.id}
            badges={<span className="pill">{a.code}</span>}
            title={a.title}
            subtitle={`${a.subtitle} · ${a.sections.length} sections`}
            onClick={() => setActId(a.id)}
            onEdit={() => setEditAct({ index, v: structuredClone(a) })}
            onDelete={() => {
              if (confirmDelete(`${a.title} and its ${a.sections.length} sections`)) update((d) => void d.acts.splice(index, 1));
            }}
          />
        )}
      />
      {editAct && <FormModal title={editAct.index >= 0 ? 'Edit act' : 'Add act'} fields={actFields} initial={editAct.v} onSave={saveAct} onClose={() => setEditAct(null)} />}
    </div>
  );
}
