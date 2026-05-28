export type BridgeSource = "paste" | "email";

export type CaseAnalysis = {
  detectedLanguage: string;
  translatedText: string;
  summary: string;
  mainRequest: string;
  urgency: "low" | "medium" | "high";
  suggestedTone: string;
  draftReply: string;
  draftReplyMepLanguage: string;
};

export type BridgeThreadState = {
  source: BridgeSource;
  status: "empty" | "processing" | "ready";
  subject: string;
  constituentEmail: string;
  originalText: string;
  receivedAt: string | null;
  updatedAt: string | null;
  mepName: string;
  mepNativeLanguage: string;
  analysis: CaseAnalysis | null;
};

export type ComplaintInput = {
  source: BridgeSource;
  subject?: string;
  constituentEmail?: string;
  mepName?: string;
  mepNativeLanguage?: string;
  text: string;
};

export type DemoEmailInput = {
  from: string;
  to?: string;
  threadId?: string;
  mepName?: string;
  mepNativeLanguage?: string;
  subject: string;
  body: string;
};
