import { useCallback, useEffect, useState } from 'react';
import type { WebhookTrigger } from '../../core/webhook.ts';
import { orc } from '../api.ts';

/** The host-wide webhook trigger list plus the write actions, mirroring useAutomations. */
export function useWebhooks() {
  const [webhooks, setWebhooks] = useState<WebhookTrigger[]>([]);
  const [port, setPort] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    const [next, boundPort] = await Promise.all([orc.listWebhooks(), orc.webhookPort().catch(() => null)]);
    setWebhooks(next);
    setPort(boundPort);
    return next;
  }, []);

  useEffect(() => {
    void refresh().catch(() => {}).finally(() => setLoading(false));
  }, [refresh]);

  const save = useCallback(async (draft: unknown) => {
    const saved = await orc.saveWebhook(draft);
    await refresh();
    return saved;
  }, [refresh]);

  const remove = useCallback(async (id: string) => {
    await orc.deleteWebhook(id);
    await refresh();
  }, [refresh]);

  return { webhooks, port, loading, refresh, save, remove };
}
