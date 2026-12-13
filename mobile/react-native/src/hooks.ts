import { useCallback, useEffect, useRef, useState } from "react";
import type { MessageResult, NexbitSend, SendTemplateInput } from "./client.js";
import { NexbitSendError } from "./errors.js";

export type SendStatus = "idle" | "sending" | "sent" | "error";

export interface SendTemplateState {
  status: SendStatus;
  result: MessageResult | undefined;
  error: NexbitSendError | undefined;
  /** Sends; resolves with the result, or undefined when it failed (the error is in `error`). */
  send: (input: SendTemplateInput) => Promise<MessageResult | undefined>;
  reset: () => void;
}

/**
 * Sends a template from a component and tracks it:
 *
 * ```tsx
 * const { send, status, error } = useSendTemplate(nexbit);
 * <Button title="Email me a code" disabled={status === "sending"} onPress={() => send({ templateId: "sign-in-code", from, to: email, data: { code } })} />
 * ```
 *
 * A second press while one send is running is ignored. Nothing updates after the component unmounts.
 */
export function useSendTemplate(client: NexbitSend): SendTemplateState {
  const [state, setState] = useState<{ status: SendStatus; result?: MessageResult; error?: NexbitSendError }>({ status: "idle" });
  const mounted = useRef(true);
  const inFlight = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const send = useCallback(
    async (input: SendTemplateInput) => {
      if (inFlight.current) return undefined;
      inFlight.current = true;
      setState({ status: "sending" });
      try {
        const result = await client.sendTemplate(input);
        if (mounted.current) setState({ status: "sent", result });
        return result;
      } catch (e) {
        const error = e instanceof NexbitSendError ? e : new NexbitSendError({ message: String(e), code: "unknown", status: 0, cause: e });
        if (mounted.current) setState({ status: "error", error });
        return undefined;
      } finally {
        inFlight.current = false;
      }
    },
    [client],
  );
  const reset = useCallback(() => setState({ status: "idle" }), []);
  return { status: state.status, result: state.result, error: state.error, send, reset };
}
