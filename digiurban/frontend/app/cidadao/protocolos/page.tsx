'use client';

import React, { useState, useMemo } from 'react';
import Link from 'next/link';
import { CitizenLayout } from '@/components/citizen/CitizenLayout';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { FileText, Search, AlertCircle, XCircle, Loader2, X, ChevronRight } from 'lucide-react';
import { useCitizenProtocols } from '@/hooks/useCitizenProtocols';
import { citizenStatusInfo } from '@/lib/citizen-protocol-status';

export default function ProtocolosPage() {
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('todos');

  // Filtros pelos status reais do backend (enum ProtocolStatus).
  // "Aguardando você" = protocolos com pendência que depende do cidadão.
  const statusTypes = [
    { id: 'todos', name: 'Todos', apiValue: undefined },
    { id: 'AGUARDANDO_VOCE', name: 'Aguardando você', apiValue: undefined },
    { id: 'RECEBIDO', name: 'Recebido', apiValue: 'VINCULADO' },
    { id: 'EM_ANDAMENTO', name: 'Em andamento', apiValue: 'PROGRESSO,ATUALIZACAO,PENDENCIA' },
    { id: 'CONCLUIDO', name: 'Pronto', apiValue: 'CONCLUIDO' },
    { id: 'CANCELADO', name: 'Cancelado', apiValue: 'CANCELADO' }
  ];
  const selectedStatusType = statusTypes.find(s => s.id === statusFilter) || statusTypes[0];

  // Buscar protocolos reais da API
  const { protocols, loading, error, summary } = useCitizenProtocols({
    status: selectedStatusType.apiValue,
    awaiting: statusFilter === 'AGUARDANDO_VOCE',
    limit: 100,
  });
  const awaitingCount = summary?.awaitingCitizen || 0;

  // Filtrar protocolos por busca (status já filtrado pela API)
  const filteredProtocols = useMemo(() => {
    if (!searchTerm) return protocols;

    const searchLower = searchTerm.toLowerCase();
    return protocols.filter(protocol =>
      protocol.number.toLowerCase().includes(searchLower) ||
      protocol.title.toLowerCase().includes(searchLower) ||
      protocol.service.name.toLowerCase().includes(searchLower) ||
      protocol.department.name.toLowerCase().includes(searchLower)
    );
  }, [protocols, searchTerm]);

  return (
    <CitizenLayout>
      <div className="space-y-6 animate-fade-in">
        {/* Header */}
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Meus pedidos</h1>
          <p className="text-sm text-gray-600 mt-0.5">Veja onde está cada pedido e quando sai a resposta</p>
        </div>

        {/* Ação necessária: o cidadão não precisa abrir protocolo por protocolo */}
        {awaitingCount > 0 && statusFilter !== 'AGUARDANDO_VOCE' && (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-lg border border-orange-200 bg-orange-50 p-4">
            <div className="flex items-start gap-3">
              <AlertCircle className="h-5 w-5 text-orange-600 mt-0.5 flex-shrink-0" />
              <p className="text-sm text-orange-900">
                <strong>{awaitingCount} {awaitingCount === 1 ? 'pedido espera' : 'pedidos esperam'} uma resposta sua</strong>
                {' '}(enviar documento, informação ou correção). Sem isso a prefeitura não consegue continuar.
              </p>
            </div>
            <Button
              size="sm"
              className="flex-shrink-0"
              onClick={() => setStatusFilter('AGUARDANDO_VOCE')}
            >
              Ver agora
            </Button>
          </div>
        )}

        {/* Busca e Filtros */}
        <div className="flex flex-col gap-3 sm:gap-4">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-gray-400" />
            <Input
              placeholder="Buscar por número, serviço..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="pl-9 pr-10 h-11 text-sm border-gray-300 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
            />
            {searchTerm && (
              <button
                onClick={() => setSearchTerm('')}
                className="absolute right-3 top-1/2 transform -translate-y-1/2 text-gray-400 hover:text-gray-600"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          {/* Chips de Status com Setas */}
          <div className="relative">
            <div
              className="flex gap-2 overflow-x-auto pb-2 snap-x snap-mandatory scrollbar-hide"
              style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}
            >
              {statusTypes.map((status) => (
                <Button
                  key={status.id}
                  variant={statusFilter === status.id ? 'default' : 'outline'}
                  size="sm"
                  onClick={() => setStatusFilter(status.id)}
                  className={cn(
                    "whitespace-nowrap flex-shrink-0 text-sm snap-start transition-all",
                    statusFilter === status.id && "shadow-md"
                  )}
                >
                  {status.name}
                  {status.id === 'AGUARDANDO_VOCE' && awaitingCount > 0 && (
                    <span className="ml-1.5 rounded-full bg-orange-500 px-1.5 text-xs font-semibold text-white">
                      {awaitingCount}
                    </span>
                  )}
                </Button>
              ))}
            </div>
          </div>
        </div>

        {/* Lista de Protocolos */}
        <div className="space-y-4">
          {loading ? (
            <Card>
              <CardContent className="p-12 text-center">
                <Loader2 className="h-12 w-12 text-gray-400 mx-auto mb-4 animate-spin" />
                <p className="text-gray-600">Carregando os pedidos...</p>
              </CardContent>
            </Card>
          ) : error ? (
            <Card>
              <CardContent className="p-12 text-center">
                <XCircle className="h-12 w-12 text-red-400 mx-auto mb-4" />
                <p className="text-gray-600 mb-2">Não foi possível carregar os pedidos</p>
                <p className="text-sm text-gray-500">{error}</p>
              </CardContent>
            </Card>
          ) : filteredProtocols.length > 0 ? (
            <ul className="space-y-3">
              {filteredProtocols.map((protocol) => {
                const p = protocol as typeof protocol & { expectedEndDate?: string | null; isLate?: boolean; slaPaused?: boolean };
                const situation = citizenStatusInfo(protocol.status, protocol.openCitizenPendingsCount || 0);
                const date = p.expectedEndDate && !p.slaPaused ? new Date(p.expectedEndDate).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : null;
                return (
                  <li key={protocol.id}>
                    <Link href={`/cidadao/protocolos/${protocol.id}`} className="flex items-center gap-3 rounded-2xl border bg-white p-4 hover:bg-gray-50">
                      <span className="min-w-0 flex-1 space-y-1">
                        <span className={situation.className}>{situation.label}</span>
                        <span className="block break-words font-semibold text-gray-900">{protocol.service.name}</span>
                        <span className="block text-sm text-gray-600">{protocol.department.name}</span>
                        <span className="block text-sm text-gray-600">
                          Nº {protocol.number}, pedido em {new Date(protocol.createdAt).toLocaleDateString('pt-BR')}
                        </span>
                        {date && (p.isLate
                          ? <span className="block text-sm font-medium text-red-700">Atrasado: era até {date}</span>
                          : <span className="block text-sm text-gray-900">Previsão: até {date}</span>)}
                      </span>
                      <ChevronRight className="h-5 w-5 shrink-0 text-gray-400" aria-hidden="true" />
                    </Link>
                  </li>
                );
              })}
            </ul>
          ) : (
            <Card>
              <CardContent className="p-12 text-center">
                <FileText className="h-12 w-12 text-gray-400 mx-auto mb-4" />
                <p className="text-gray-600 mb-2">Nenhum pedido encontrado</p>
                <p className="text-sm text-gray-500">
                  {searchTerm || statusFilter !== 'todos'
                    ? 'Tente outra palavra ou toque em Todos'
                    : 'Escolha um serviço para fazer o primeiro.'}
                </p>
              </CardContent>
            </Card>
          )}
        </div>
      </div>

      {/* CSS para ocultar scrollbar mas manter funcionalidade */}
      <style jsx global>{`
        .scrollbar-hide {
          -ms-overflow-style: none;
          scrollbar-width: none;
        }
        .scrollbar-hide::-webkit-scrollbar {
          display: none;
        }
      `}</style>
    </CitizenLayout>
  );
}
