import { useState } from 'react';
import { api } from '../api/client';
import type { ImportResult } from '../api/types';
import { Card, Icon, PageHead, useAction } from '../ui/kit';
import { Link } from '../lib/router';
import { navigate } from '../lib/router';
import { IMPORT_TEMPLATE, parseCsv, type ParsedCsv } from '../lib/csvparse';

const MAX = 200;

/** Importer son cheptel depuis un tableur : modèle à télécharger, vérification sans rien écrire, puis import « tout ou rien ». */
export function ImportPage() {
  const [file, setFile] = useState<{ name: string; csv: ParsedCsv } | null>(null);
  const [check, setCheck] = useState<ImportResult | null>(null);
  const { busy, run } = useAction();

  const template = () => {
    const url = URL.createObjectURL(new Blob([IMPORT_TEMPLATE], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a'); a.href = url; a.download = 'modele-import-animaux.csv'; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const pick = async (f: File | undefined) => {
    setCheck(null);
    if (!f) return setFile(null);
    setFile({ name: f.name, csv: parseCsv(await f.text()) });
  };
  const rows = file?.csv.rows ?? [];
  const tooMany = rows.length > MAX;
  const verify = async () => { const r = await run(() => api.post<ImportResult>('/animals/import', { rows, dryRun: true })); if (r) setCheck(r); };
  const doImport = async () => {
    const r = await run(() => api.post<ImportResult>('/animals/import', { rows, dryRun: false }), 'Import terminé');
    if (r?.created) navigate('/animaux');
  };

  return (
    <>
      <PageHead title="Importer un tableur" sub="Ajoutez d'un coup les fiches de votre cheptel (200 lignes au maximum)." />
      <Card title="1. Télécharger le modèle">
        <p>Remplissez-le dans Excel : une ligne par animal ou par lot. Colonnes : <b>espece</b> et <b>nom</b> (obligatoires), race, sexe (M ou F), naissance (JJ/MM/AAAA), effectif (pour un lot), poids, boucle, zone.</p>
        <p className="mute">Puis « Enregistrer sous » → <b>CSV UTF-8</b>. La zone est facultative : sans elle, c'est celle de votre profil.</p>
        <button type="button" className="btn" onClick={template}><Icon name="download" /> Télécharger le modèle</button>
      </Card>
      <Card title="2. Choisir votre fichier">
        <input type="file" accept=".csv,text/csv" aria-label="Fichier CSV" onChange={(e) => void pick(e.target.files?.[0])} />
        {file && (
          <p role="status">{file.name} : <b>{rows.length}</b> ligne(s) lue(s){file.csv.headers.length ? <span className="mute"> · colonnes : {file.csv.headers.join(', ')}</span> : null}</p>
        )}
        {tooMany && <div className="banner err" role="alert">Ce fichier a {rows.length} lignes : coupez-le en fichiers de {MAX} lignes au maximum.</div>}
        {file && rows.length === 0 && <div className="banner err" role="alert">Aucune ligne trouvée. Vérifiez que la première ligne contient les en-têtes.</div>}
        <button type="button" className="btn pri" disabled={busy || !rows.length || tooMany} onClick={() => void verify()}>Vérifier sans importer</button>
      </Card>
      {check && (
        <Card title="3. Résultat de la vérification">
          {check.errors.length === 0 ? (
            <>
              <div className="banner ok" role="status"><b>{check.valid}</b> fiche(s) prête(s) à être créée(s). Rien n'est encore enregistré.</div>
              <button type="button" className="btn pri" disabled={busy} onClick={() => void doImport()}>Importer {check.valid} fiche(s)</button>
            </>
          ) : (
            <>
              <div className="banner err" role="alert"><b>{check.errors.length}</b> problème(s) : rien ne sera importé tant qu'ils ne sont pas corrigés dans le fichier (la ligne 1 est l'en-tête).</div>
              <ul className="rows">{check.errors.map((e, i) => <li key={i} className="row"><div><b>Ligne {e.line}</b> <span className="mute">· {e.message}</span></div></li>)}</ul>
              <p className="mute">Corrigez le fichier dans Excel, puis choisissez-le à nouveau.</p>
            </>
          )}
        </Card>
      )}
      <p><Link to="/animaux" className="more">Retour aux animaux</Link></p>
    </>
  );
}
