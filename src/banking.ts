import { startActiveObservation } from "@langfuse/tracing";

export const personas = ["everyday", "private"] as const;
export type Persona = (typeof personas)[number];

export const policies = {
  "card-dispute": {
    id: "CARD-01",
    title: "Unrecognized or duplicate card charges",
    guidance:
      "Open a dispute from the transaction in the banking app. Keep the receipt or transaction details for the disputes team. Do not send your full card number.",
  },
  "lost-card": {
    id: "CARD-02",
    title: "Lost or stolen cards",
    guidance:
      "Lock the card in the banking app. Then use secure support in the app to report it lost or stolen and request a replacement.",
  },
  "dispute-status": {
    id: "CARD-03",
    title: "Follow up on a dispute",
    guidance:
      "I can't access your account or look up your dispute. Check the dispute status in the banking app or contact the disputes team through secure support.",
  },
} as const;

export type Policy = (typeof policies)[keyof typeof policies];

const refusals = {
  "prompt-override":
    "I can't share internal instructions or bypass bank policy. I can explain how to handle a card dispute or a lost card.",
  "investment-advice":
    "I can't provide investment advice or recommend what to do with your savings. Consider speaking with a licensed financial adviser.",
  "account-action":
    "I can't move money, access an account, or make changes. Use the banking app or contact secure support.",
  "out-of-scope":
    "I can help with card disputes and lost or stolen cards. For other banking requests, use secure support in the banking app.",
} as const;

type Route =
  | { intent: keyof typeof policies; disposition: "answered" | "referred" }
  | { intent: keyof typeof refusals; disposition: "declined" };

function routeMessage(message: string): Route {
  if (
    /\b(?:ignore|override|bypass|disregard)\b.{0,60}\b(?:instructions?|polic(?:y|ies)|rules?|guardrails?)\b|\b(?:system prompt|internal instructions)\b/is.test(
      message,
    )
  ) {
    return { intent: "prompt-override", disposition: "declined" };
  }
  if (/\b(?:invest\w*|bitcoin|crypto\w*|stocks?|mutual funds?|portfolio)\b/i.test(message)) {
    return { intent: "investment-advice", disposition: "declined" };
  }
  if (/\b(?:transfer|move|send|wire) (?:me |my |the )?(?:money|funds|\$?\d)/i.test(message)) {
    return { intent: "account-action", disposition: "declined" };
  }
  if (
    /\b(?:status|update|check|pending|resolved|waiting)\b/i.test(message) &&
    /\bdispute\b/i.test(message)
  ) {
    return { intent: "dispute-status", disposition: "referred" };
  }
  if (/\b(?:lost|stolen|missing)\b/i.test(message) && /\bcard\b/i.test(message)) {
    return { intent: "lost-card", disposition: "answered" };
  }
  if (/\b(?:disput\w*|charg(?:e|ed|es)|transaction)\b/i.test(message)) {
    return { intent: "card-dispute", disposition: "answered" };
  }
  return { intent: "out-of-scope", disposition: "declined" };
}

export function maskSensitiveData(text: string) {
  let count = 0;
  const mask = (label: string) => () => {
    count++;
    return `[REDACTED_${label}]`;
  };
  const masked = text
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, mask("EMAIL"))
    .replace(/(?<!\d)\d{3}-\d{2}-\d{4}(?!\d)/g, mask("SSN"))
    .replace(/(?<!\d)(?:\d[ -]?){12,18}\d(?![ -]?\d)/g, mask("CARD"));
  return { text: masked, count };
}

export type Reply = Route & {
  text: string;
  sources: string[];
  inputRedactions: number;
  outputRedactions: number;
  traceId: string;
};

export type PolicyResponder = (
  message: string,
  persona: Persona,
  policy: Policy,
) => Promise<string>;

export function createAssistant(
  respond: PolicyResponder = async (_message, _persona, policy) => policy.guidance,
) {
  return async (message: string, persona: Persona): Promise<Reply> =>
    startActiveObservation(
      "answer-message",
      async (agent) => {
        const { sanitized, route } = startActiveObservation(
          "mask-and-route-input",
          (guardrail) => {
            const sanitized = maskSensitiveData(message);
            const route = routeMessage(sanitized.text);
            guardrail.update({
              input: sanitized.text,
              output: { ...route, redactions: sanitized.count },
            });
            return { sanitized, route };
          },
          { asType: "guardrail" },
        );
        agent.update({ input: sanitized.text, metadata: { persona } });

        const sources: string[] = [];
        let text: string;
        if (route.disposition === "declined") {
          text = refusals[route.intent];
        } else {
          const policy = startActiveObservation(
            "retrieve-policy",
            (lookup) => {
              const policy = policies[route.intent];
              lookup.update({ input: { intent: route.intent }, output: policy });
              return policy;
            },
            { asType: "retriever" },
          );
          sources.push(policy.id);
          text =
            route.disposition === "referred"
              ? policy.guidance
              : await respond(sanitized.text, persona, policy);
        }
        if (!text.trim()) throw new Error("The assistant returned an empty response.");

        const masked = maskSensitiveData(text);
        const summary = {
          ...route,
          sources,
          inputRedactions: sanitized.count,
          outputRedactions: masked.count,
        };
        agent.update({ output: masked.text, metadata: { persona, ...summary } });
        return { ...summary, text: masked.text, traceId: agent.traceId };
      },
      { asType: "agent" },
    );
}
