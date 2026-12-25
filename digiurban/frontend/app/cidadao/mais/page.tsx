'use client';
import { confirmDialog } from '@/lib/dialogs'

import { CitizenLayout } from '@/components/citizen/CitizenLayout';
import { Card, CardContent } from '@/components/ui/card';
import { useCitizenAuth } from '@/contexts/CitizenAuthContext';
import {
  ClipboardList,
  FileCheck,
  Bell,
  Settings,
  HelpCircle,
  Info,
  LogOut,
  ChevronRight,
  ScanFace,
  User,
  Users,
  Shield,
  MessageSquare,
  Trash2
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import { MunicipioSwitcher } from '@/components/citizen/MunicipioSwitcher';
import { AppearanceSetting } from '@/components/liquid-glass/AppearanceSetting';
import { SUPPORT_EMAIL } from '@/components/legal/LegalPage';

interface MenuItem {
  id: string;
  label: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
  href?: string;
  badge?: number | string;
  onClick?: () => void;
  variant?: 'default' | 'danger';
}

export default function MaisPage() {
  const router = useRouter();
  const { logout, citizen } = useCitizenAuth();

  const handleLogout = async () => {
    if (await confirmDialog('Deseja realmente sair?')) {
      await logout();
    }
  };

  const menuItems: MenuItem[] = [
    {
      id: 'profile',
      label: 'Meu perfil',
      description: 'Dados pessoais, endereço e contato',
      icon: User,
      href: '/cidadao/perfil',
    },
    {
      id: 'family',
      label: 'Minha família',
      description: 'Pessoas da sua casa e pedidos em nome delas',
      icon: Users,
      href: '/cidadao/familia',
    },
    {
      id: 'my-data',
      label: 'Meus dados',
      description: 'Imóvel, veículo e negócio',
      icon: ClipboardList,
      href: '/cidadao/meus-dados',
    },
    {
      id: 'documents',
      label: 'Meus documentos',
      description: 'Documentos pessoais e assinaturas digitais',
      icon: FileCheck,
      href: '/cidadao/documentos',
    },
    {
      id: 'face',
      label: 'Biometria facial',
      description: 'Cadastrar o seu rosto ou testar se ele é reconhecido',
      icon: ScanFace,
      href: '/cidadao/biometria-facial',
    },
    {
      id: 'help',
      label: 'Ajuda e suporte',
      description: 'Dúvidas comuns e como falar com a gente',
      icon: HelpCircle,
      href: '/suporte',
    },
    {
      id: 'legal',
      label: 'Privacidade e termos',
      description: 'Política de privacidade, termos de uso e seus direitos',
      icon: Info,
      href: '/legal',
    },
    {
      id: 'sources',
      label: 'Fontes oficiais',
      description: 'De onde vêm as informações de governo (sites .gov.br)',
      icon: Shield,
      href: '/fontes-oficiais',
    },
  ];

  const dangerItems: MenuItem[] = [
    {
      id: 'logout',
      label: 'Sair',
      description: 'Encerrar sessão',
      icon: LogOut,
      onClick: handleLogout,
      variant: 'danger',
    },
  ];

  return (
    <CitizenLayout>
      <div className="space-y-6">
        {/* Header */}
        <div>
          <h1 className="text-2xl font-bold text-gray-900">{citizen?.name?.split(' ')[0] || 'Eu'}</h1>
          <p className="text-gray-600 mt-1">Seu cadastro, sua família e seus documentos</p>
        </div>

        {/* User Info Card */}
        <Card className="border-blue-200 bg-blue-50">
          <CardContent className="p-4">
            <div className="flex items-center gap-4">
              <div className="h-12 w-12 bg-blue-600 rounded-full flex items-center justify-center flex-shrink-0">
                <span className="text-white font-bold text-lg">
                  {citizen?.name?.charAt(0).toUpperCase()}
                </span>
              </div>
              <div className="flex-1 min-w-0">
                <p className="font-semibold text-gray-900 truncate">{citizen?.name}</p>
                <p className="text-sm text-gray-600 truncate">
                  CPF: {citizen?.cpf?.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '***.$2.$3-**')}
                </p>
              </div>
              <button
                onClick={() => router.push('/cidadao/perfil')}
                className="text-blue-600 hover:text-blue-700"
              >
                <ChevronRight className="h-5 w-5" />
              </button>
            </div>
          </CardContent>
        </Card>

        {/* Trocar de município (só aparece com cadastro em 2+ prefeituras) */}
        <MunicipioSwitcher />

        {/* Menu Items */}
        <div className="space-y-2">
          {menuItems.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                onClick={() => item.onClick ? item.onClick() : item.href && router.push(item.href)}
                className="w-full bg-white border border-gray-200 rounded-lg p-4 hover:bg-gray-50 active:bg-gray-100 transition-colors"
              >
                <div className="flex items-center gap-4">
                  <div className="bg-gray-100 p-2.5 rounded-lg flex-shrink-0">
                    <Icon className="h-5 w-5 text-gray-700" />
                  </div>
                  <div className="flex-1 text-left min-w-0">
                    <div className="flex items-center gap-2">
                      <p className="font-semibold text-gray-900">{item.label}</p>
                      {item.badge && (
                        <span className="bg-red-500 text-white text-xs font-bold px-2 py-0.5 rounded-full min-w-[20px] text-center">
                          {item.badge}
                        </span>
                      )}
                    </div>
                    <p className="text-sm text-gray-600 truncate">{item.description}</p>
                  </div>
                  <ChevronRight className="h-5 w-5 text-gray-400 flex-shrink-0" />
                </div>
              </button>
            );
          })}
        </div>

        {/* Aparência: automático (segue o aparelho), claro ou escuro */}
        <AppearanceSetting />

        {/* Separator */}
        <div className="border-t border-gray-200" />

        {/* Danger Items */}
        <div className="space-y-2">
          {dangerItems.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                onClick={() => item.onClick ? item.onClick() : item.href && router.push(item.href)}
                className="w-full bg-white border border-red-200 rounded-lg p-4 hover:bg-red-50 active:bg-red-100 transition-colors"
              >
                <div className="flex items-center gap-4">
                  <div className="bg-red-100 p-2.5 rounded-lg flex-shrink-0">
                    <Icon className="h-5 w-5 text-red-600" />
                  </div>
                  <div className="flex-1 text-left min-w-0">
                    <p className="font-semibold text-red-600">{item.label}</p>
                    <p className="text-sm text-red-500 truncate">{item.description}</p>
                  </div>
                  <ChevronRight className="h-5 w-5 text-red-400 flex-shrink-0" />
                </div>
              </button>
            );
          })}
        </div>

        {/* App Info */}
        <Card className="bg-gray-50 border-gray-200">
          <CardContent className="p-4 text-center">
            <div className="flex items-center justify-center gap-2 mb-2">
              <Shield className="h-4 w-4 text-gray-500" />
              <p className="text-sm font-medium text-gray-700">Portal do Cidadão</p>
            </div>
            <p className="text-xs text-gray-500">Versão 1.0.0</p>
            <p className="text-xs text-gray-500 mt-2">
              O Digiurban é a plataforma digital usada pela sua prefeitura. Não é um órgão de governo.{' '}
              <a href="/fontes-oficiais" className="underline">Fontes oficiais</a>
            </p>
            <p className="text-xs text-gray-500 mt-1">
              Suporte: <a href={`mailto:${SUPPORT_EMAIL}`} className="underline">{SUPPORT_EMAIL}</a>
            </p>
            {/* excluir a conta fica aqui, discreto: não é opção do dia a dia */}
            <p className="text-xs text-gray-500 mt-3">
              <a href="/cidadao/perfil?excluir=1" className="underline">Excluir minha conta</a>
            </p>
          </CardContent>
        </Card>
      </div>
    </CitizenLayout>
  );
}
