'use client'

import { useState } from 'react'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { senseClass } from '@/lib/senses'
import { GitBranch, MessageSquare } from 'lucide-react'
import { ProtocolStage, ProtocolInteraction } from '@/types/protocol-enhancements'
import { ProtocolStagesTab } from './ProtocolStagesTab'
import { ProtocolInteractionsTab } from './ProtocolInteractionsTab'
import { PendingCreationContext } from './protocol-pending-context'

interface ProtocolCommunicationTabProps {
  protocolId: string
  stages: ProtocolStage[]
  interactions?: ProtocolInteraction[]
  onRefresh: () => void
  onCreatePendingRequest?: (context: PendingCreationContext) => void
}

export function ProtocolCommunicationTab({
  protocolId,
  stages,
  interactions = [],
  onRefresh,
  onCreatePendingRequest
}: ProtocolCommunicationTabProps) {
  const [activeSubTab, setActiveSubTab] = useState<'timeline' | 'messages'>('messages')

  const unreadCount = interactions.filter(i => !i.isRead).length

  return (
    <div className="space-y-4">
      <Tabs value={activeSubTab} onValueChange={(v) => setActiveSubTab(v as 'timeline' | 'messages')}>
        <TabsList className="grid w-full grid-cols-2">
          <TabsTrigger value="messages" className="flex items-center gap-2">
            <MessageSquare className="h-4 w-4" />
            <span>Mensagens</span>
            {unreadCount > 0 && <span className={senseClass('waiting')}>{unreadCount}</span>}
          </TabsTrigger>
          <TabsTrigger value="timeline" className="flex items-center gap-2">
            <GitBranch className="h-4 w-4" />
            <span>Etapas</span>
          </TabsTrigger>
        </TabsList>

        {/* Etapas */}
        <TabsContent value="timeline" className="mt-4">
          <ProtocolStagesTab
            protocolId={protocolId}
            stages={stages}
            onRefresh={onRefresh}
            onCreatePendingRequest={onCreatePendingRequest}
          />
        </TabsContent>

        {/* Mensagens e Interações */}
        <TabsContent value="messages" className="mt-4">
          <ProtocolInteractionsTab
            protocolId={protocolId}
            isServer={true}
          />
        </TabsContent>
      </Tabs>
    </div>
  )
}
