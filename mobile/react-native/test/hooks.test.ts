import { describe, expect, it } from "vitest";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { createElement } from "react";
import { NexbitSend, useSendTemplate, type SendTemplateState } from "../src/index.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const KEY = "nbk_test_0123456789abcdefghjkmnpqrstvwxyz0123456789abcdefghjk";

function deferredFetch() {
  const pending: ((r: Response) => void)[] = [];
  const fn = (() => new Promise<Response>((resolve) => pending.push(resolve))) as unknown as typeof fetch;
  return { fn, pending };
}

function mount(client: NexbitSend) {
  const seen: SendTemplateState[] = [];
  function Probe() {
    seen.push(useSendTemplate(client));
    return null;
  }
  let r!: ReactTestRenderer;
  act(() => {
    r = create(createElement(Probe));
  });
  return { seen, latest: () => seen[seen.length - 1]!, unmount: () => act(() => r.unmount()) };
}

const ok = () => new Response(JSON.stringify({ id: "msg_1", object: "message", status: "queued", mode: "test", recipients: [] }), { status: 202 });
const input = { templateId: "t", from: "a@acme.test", to: "ada@example.test" };

describe("useSendTemplate", () => {
  it("moves from idle to sending to sent, and ignores double presses", async () => {
    const f = deferredFetch();
    const h = mount(new NexbitSend({ apiKey: KEY }, { fetch: f.fn }));
    expect(h.latest().status).toBe("idle");
    let p!: Promise<unknown>;
    await act(async () => {
      p = h.latest().send(input);
      void h.latest().send(input); // second press while sending
    });
    expect(h.latest().status).toBe("sending");
    expect(f.pending).toHaveLength(1);
    await act(async () => {
      f.pending[0]!(ok());
      await p;
    });
    expect(h.latest().status).toBe("sent");
    expect(h.latest().result?.id).toBe("msg_1");
    act(() => h.latest().reset());
    expect(h.latest().status).toBe("idle");
  });

  it("reports errors and stays quiet after unmount", async () => {
    const f = deferredFetch();
    const h = mount(new NexbitSend({ apiKey: KEY }, { fetch: f.fn, maxRetries: 0 }));
    let p!: Promise<unknown>;
    await act(async () => {
      p = h.latest().send(input);
    });
    await act(async () => {
      f.pending[0]!(new Response(JSON.stringify({ error: { code: "client_token_template_not_allowed", message: "no" } }), { status: 403 }));
      expect(await p).toBeUndefined();
    });
    expect(h.latest().status).toBe("error");
    expect(h.latest().error?.code).toBe("client_token_template_not_allowed");

    let q!: Promise<unknown>;
    await act(async () => {
      q = h.latest().send(input);
    });
    const renders = h.seen.length;
    h.unmount();
    f.pending[1]!(ok());
    await q;
    expect(h.seen.length).toBe(renders);
  });
});
