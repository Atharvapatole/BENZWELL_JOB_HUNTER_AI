interface CfQueue<T> {
  send(message: T): Promise<void>;
}

interface CfScheduledEvent {
  scheduledTime: number;
  cron: string;
}

interface CfQueueMessage<T> {
  body: T;
  ack(): void;
  retry(options?: { delaySeconds?: number }): void;
}

interface CfMessageBatch<T> {
  messages: CfQueueMessage<T>[];
}

interface Env {
  APP_BASE_URL: string;
  WORKER_SHARED_SECRET: string;
  JOB_QUEUE: CfQueue<TaskMessage>;
}

interface TaskMessage {
  endpoint: "/api/cron/daily-job-search" | "/api/cron/retry-and-catchup";
  triggeredAt: string;
}

const worker = {
  async scheduled(event: CfScheduledEvent, env: Env): Promise<void> {
    const endpoint =
      event.cron === "0 8 * * *" ? "/api/cron/retry-and-catchup" : "/api/cron/daily-job-search";

    await env.JOB_QUEUE.send({
      endpoint,
      triggeredAt: new Date(event.scheduledTime).toISOString(),
    });
  },

  async queue(batch: CfMessageBatch<TaskMessage>, env: Env): Promise<void> {
    for (const msg of batch.messages) {
      try {
        const target = `${env.APP_BASE_URL.replace(/\/$/, "")}${msg.body.endpoint}`;
        const res = await fetch(target, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-cron-secret": env.WORKER_SHARED_SECRET,
          },
          body: JSON.stringify({
            triggerSource: "cloudflare_worker",
            triggeredAt: msg.body.triggeredAt,
          }),
        });

        if (!res.ok) {
          throw new Error(`Cron API returned ${res.status}`);
        }
        msg.ack();
      } catch (err) {
        console.error("BENZWELL Worker task retry:", err);
        msg.retry({ delaySeconds: 60 });
      }
    }
  },
};

export default worker;
