'use client';

/** Super-admin › Privacidade: proteção de RG, nome da mãe e renda. Passo a passo: docs/CIFRA-DADOS-CIDADAO.md */

import { useCallback, useEffect, useState } from 'react';
import { Loader2, TriangleAlert } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { useToast } from '@/hooks/use-toast';
import { confirmDialog } from '@/lib/dialogs';

interface Status {
  options: {
    fieldCipherWrite: boolean;
    fieldCipherConvert: boolean;
    fieldCipherLastRunAt: string | null;
    fieldCipherLastRunSummary: { direction: 'SEAL' | 'OPEN'; changed: number; failed: number; finished: boolean } | null;
  };
  counts: Record<'citizens' | 'people', { plain: number; sealed: number }>;
  running: 'SEAL' | 'OPEN' | null;
  /** null = ainda não existe chave; false = a chave guardada não abre com o segredo atual do servidor */
  keyReadable?: boolean | null;
}

const WARN_WRITE =
  'Antes de ligar, faça a cópia do banco E guarde o JWT_SECRET: sem ele, estes dados não abrem mais. Depois de ligar, o sistema não pode voltar para uma versão antiga sem antes desfazer a proteção. Já fez as duas coisas?';
const WARN_CONVERT = 'Os cadastros antigos vão ser protegidos aos poucos, a cada 5 minutos. A cópia do banco e o JWT_SECRET já estão guardados?';
const WARN_UNDO = 'Todos os dados protegidos voltam a ficar em texto comum no banco. Continuar?';

async function api(url = '', init?: RequestInit) {
  const res = await fetch(`/api/platform/privacy/field-cipher${url}`, { credentials: 'include', headers: { 'Content-Type': 'application/json' }, ...init });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Não foi possível concluir. Tente de novo.');
  return data;
}

export default function FieldCipherSettings({ isAdmin }: { isAdmin: boolean }) {
  const { toast } = useToast();
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    setError('');
    return api().then(setStatus).catch((e) => setError(e.message));
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const run = async (action: () => Promise<string | void>, question?: string) => {
    if (question && !(await confirmDialog(question))) return;
    setBusy(true);
    try {
      const message = await action();
      if (message) toast({ title: message });
      await load();
    } catch (e: any) {
      toast({ title: e.message, variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };
  const save = (body: object) => api('', { method: 'PUT', body: JSON.stringify(body) }).then(() => 'Opção salva');

  const { options, counts } = status || {};
  const plain = counts ? counts.citizens.plain + counts.people.plain : 0;
  const sealed = counts ? counts.citizens.sealed + counts.people.sealed : 0;
  const number = (value: number) => value.toLocaleString('pt-BR');

  return (
    <Card>
      <CardHeader>
        <CardTitle>Proteção de RG, nome da mãe e renda</CardTitle>
        <CardDescription>Guarda estes dados do cadastro embaralhados no banco. Nas telas, nada muda para quem usa.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {error ? (
          <div className="flex items-center gap-3 text-sm text-gray-600">
            {error} <Button variant="outline" size="sm" onClick={load}>Tentar de novo</Button>
          </div>
        ) : !options ? (
          <Loader2 className="h-5 w-5 animate-spin text-gray-500" />
        ) : (
          <>
            {status?.keyReadable === false && (
              <p role="alert" className="flex items-start gap-2 rounded-lg border border-red-300 p-3 text-sm font-medium">
                <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                Os dados protegidos não estão abrindo: o JWT_SECRET do servidor não é o mesmo de quando a proteção foi ligada. Nada foi perdido. Volte o segredo antigo no servidor e não apague a cópia do banco.
              </p>
            )}
            <p className="flex items-start gap-2 rounded-lg border p-3 text-sm text-gray-600">
              <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
              Só ligue depois de guardar uma cópia do banco e o JWT_SECRET do servidor. Sem ele, os dados protegidos não abrem mais.
            </p>
            <div className="flex items-center justify-between gap-4 rounded-lg border p-4">
              <div>
                <p className="font-medium">1. Proteger o que for gravado de agora em diante</p>
                <p className="text-sm text-gray-500">Vale para cadastros novos e alterados.</p>
              </div>
              <Switch aria-label="Proteger o que for gravado de agora em diante" checked={options.fieldCipherWrite} disabled={!isAdmin || busy} onCheckedChange={(write) => run(() => save({ write }), write ? WARN_WRITE : undefined)} />
            </div>
            <div className="flex items-center justify-between gap-4 rounded-lg border p-4">
              <div>
                <p className="font-medium">2. Proteger também os cadastros antigos</p>
                <p className="text-sm text-gray-500">Aos poucos, a cada 5 minutos. Pode desligar e continuar depois.</p>
              </div>
              <Switch aria-label="Proteger também os cadastros antigos" checked={options.fieldCipherConvert} disabled={!isAdmin || busy || !options.fieldCipherWrite} onCheckedChange={(convert) => run(() => save({ convert }), convert ? WARN_CONVERT : undefined)} />
            </div>
            <p className="text-sm text-gray-600">
              Protegidos: <strong>{number(sealed)}</strong> · Em texto comum: <strong>{number(plain)}</strong>
              {status?.running && ' · trabalhando agora'}
              {options.fieldCipherLastRunAt && ` · última rodada: ${new Date(options.fieldCipherLastRunAt).toLocaleString('pt-BR')}`}
            </p>
            {isAdmin && (
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" disabled={busy} onClick={() => run(load)}>Atualizar</Button>
                <Button
                  variant="outline"
                  disabled={busy || !sealed}
                  onClick={() =>
                    run(async () => {
                      const r = await api('/verify', { method: 'POST' });
                      if (r.failed) throw new Error(`${number(r.failed)} de ${number(r.checked)} valores não abriram. Não apague a cópia do banco.`);
                      return `Todos os ${number(r.checked)} valores protegidos abrem.`;
                    })
                  }
                >
                  Conferir se tudo abre
                </Button>
                <Button variant="outline" disabled={busy || !sealed || options.fieldCipherWrite} onClick={() => run(async () => { await api('/undo', { method: 'POST' }); }, WARN_UNDO)}>
                  Desfazer a proteção
                </Button>
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
