'use client';

/**
 * Meus dados — o que o cidadão deixou guardado para não digitar de novo.
 * "Eu" e "Minha família" levam às telas que já existem; imóvel, veículo e
 * negócio são fichas (components/citizen/cards) que ele guarda, corrige e apaga.
 */

import { useState } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import { ChevronRight, Loader2, Plus, User, Users } from 'lucide-react';
import { CitizenLayout } from '@/components/citizen/CitizenLayout';
import { CardFormDialog } from '@/components/citizen/cards/CardFormDialog';
import { CitizenCardItem } from '@/components/citizen/cards/CitizenCardItem';
import { CARD_KINDS, CARD_KIND_INFO, type CardKind, type CitizenCard } from '@/components/citizen/cards/card-kinds';
import { useCitizenCards } from '@/components/citizen/cards/useCitizenCards';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { confirmDialog } from '@/lib/dialogs';

const LINKS = [
  { href: '/cidadao/perfil', icon: User, title: 'Eu', text: 'Nome, contato e endereço' },
  { href: '/cidadao/familia', icon: Users, title: 'Minha família', text: 'Pessoas da sua casa' },
];

const sectionId = (kind: CardKind) => `ficha-${kind.toLowerCase()}`;

export default function MeusDadosPage() {
  const { cards, maxPerKind, loading, error, reload, create, update, confirm, remove } = useCitizenCards();
  const [choosing, setChoosing] = useState(false);
  const [form, setForm] = useState<{ kind: CardKind; card?: CitizenCard } | null>(null);

  const handleConfirm = async (card: CitizenCard) => {
    try {
      await confirm(card.id);
      toast.success(`${card.label}: dados conferidos.`);
    } catch (failure: any) {
      toast.error(failure?.status ? failure.message : 'Não foi possível confirmar. Tente de novo.');
    }
  };

  const handleDelete = async (card: CitizenCard) => {
    const ok = await confirmDialog(`Apagar "${card.label}"?\nOs dados desta ficha saem daqui na hora. Os pedidos que você já fez não mudam.`);
    if (!ok) return;
    try {
      await remove(card.id);
      toast.success(`${card.label} foi apagada.`);
      // o botão tocado sumiu: o foco volta para o título do grupo
      setTimeout(() => document.getElementById(sectionId(card.kind))?.focus(), 0);
    } catch (failure: any) {
      toast.error(failure?.status ? failure.message : 'Não foi possível apagar. Tente de novo.');
    }
  };

  return (
    <CitizenLayout>
      <div className="mx-auto w-full max-w-2xl space-y-5">
        <div>
          <h1 className="text-gray-900">Meus dados</h1>
          <p className="mt-0.5 text-sm text-gray-600">
            Guarde aqui o que os pedidos sempre perguntam, para não digitar de novo. Para tirar uma ficha, toque em Apagar.
          </p>
        </div>

        <Button size="lg" className="h-12 w-full text-base" onClick={() => setChoosing(true)} disabled={loading || Boolean(error)}>
          <Plus className="mr-2 h-5 w-5" aria-hidden="true" />
          Guardar um dado
        </Button>

        <ul className="divide-y overflow-hidden rounded-2xl border bg-white">
          {LINKS.map(({ href, icon: Icon, title, text }) => (
            <li key={href}>
              <Link href={href} className="flex items-center gap-3 px-4 py-3 hover:bg-gray-50">
                <Icon className="h-5 w-5 shrink-0 text-gray-500" aria-hidden="true" />
                <span className="min-w-0 flex-1">
                  <span className="block font-medium text-gray-900">{title}</span>
                  <span className="block text-sm text-gray-600">{text}</span>
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-gray-400" aria-hidden="true" />
              </Link>
            </li>
          ))}
        </ul>

        {loading ? (
          <div role="status" className="flex justify-center py-12">
            <Loader2 className="h-7 w-7 animate-spin text-gray-400" aria-hidden="true" />
            <span className="sr-only">Abrindo os seus dados</span>
          </div>
        ) : error ? (
          <div role="alert" className="space-y-3 rounded-2xl border bg-white p-4 text-center">
            <p className="text-sm text-gray-700">{error}</p>
            <Button variant="outline" onClick={reload}>Tentar de novo</Button>
          </div>
        ) : (
          <>
            {CARD_KINDS.map((kind) => {
              const info = CARD_KIND_INFO[kind];
              const Icon = info.icon;
              const list = cards.filter((card) => card.kind === kind);
              return (
                <section key={kind} aria-labelledby={sectionId(kind)} className="space-y-2">
                  <h2 id={sectionId(kind)} tabIndex={-1} className="flex items-center gap-2 text-base font-semibold text-gray-900 outline-none">
                    <Icon className="h-5 w-5 text-gray-500" aria-hidden="true" />
                    {info.title}
                  </h2>
                  {list.length === 0 ? (
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-dashed p-4">
                      <p className="min-w-0 flex-1 basis-40 text-sm text-gray-600">Nada guardado. {info.purpose}</p>
                      <Button size="sm" variant="outline" onClick={() => setForm({ kind })} aria-label={`Adicionar: ${info.title}`}>
                        Adicionar
                      </Button>
                    </div>
                  ) : (
                    <ul className="space-y-3">
                      {list.map((card) => (
                        <CitizenCardItem
                          key={card.id}
                          card={card}
                          onEdit={() => setForm({ kind, card })}
                          onConfirm={() => handleConfirm(card)}
                          onDelete={() => handleDelete(card)}
                        />
                      ))}
                    </ul>
                  )}
                </section>
              );
            })}
            <p className="text-center text-xs text-gray-500">
              As fichas ficam guardadas com proteção e servem só para os seus pedidos, no portal ou no balcão.
            </p>
          </>
        )}
      </div>

      <Dialog open={choosing} onOpenChange={setChoosing}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>O que você quer guardar?</DialogTitle>
            <DialogDescription>Você pode guardar até {maxPerKind} de cada tipo.</DialogDescription>
          </DialogHeader>
          <ul className="divide-y rounded-xl border">
            {CARD_KINDS.map((kind) => {
              const info = CARD_KIND_INFO[kind];
              const Icon = info.icon;
              const full = cards.filter((card) => card.kind === kind).length >= maxPerKind;
              return (
                <li key={kind}>
                  <button
                    type="button"
                    disabled={full}
                    onClick={() => {
                      setChoosing(false);
                      setForm({ kind });
                    }}
                    className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    <Icon className="h-5 w-5 shrink-0 text-gray-500" aria-hidden="true" />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium text-gray-900">{info.title}</span>
                      <span className="block text-sm text-gray-600">
                        {full ? `Você já tem ${maxPerKind}. Apague uma para guardar outra.` : info.purpose}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </DialogContent>
      </Dialog>

      {form && (
        <CardFormDialog
          key={form.card?.id || form.kind}
          kind={form.kind}
          card={form.card}
          onClose={() => setForm(null)}
          onSave={async (input) => {
            if (form.card) await update(form.card.id, input);
            else await create({ kind: form.kind, label: input.label || '', data: input.data || {} });
            toast.success('Dados guardados.');
          }}
        />
      )}
    </CitizenLayout>
  );
}
