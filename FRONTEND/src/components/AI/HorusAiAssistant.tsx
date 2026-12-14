import { useEffect, useRef, useState } from "react";
import {
  Sparkles,
  Send,
  X,
  LoaderCircle,
  Trash2,
} from "lucide-react";
import { aiService } from "@/services/api/aiService";

type Message = {
  role: "user" | "assistant";
  text: string;
};

type Props = {
  page: string;
};

const shortcuts = [
  "Como calcular o preço de venda?",
  "Qual a diferença entre margem e markup?",
  "Como converter caixas em unidades?",
  "Como importar uma nota fiscal XML?",
];

export default function HorusAiAssistant({
  page,
}: Props) {
  const [open, setOpen] = useState(false);
  const [question, setQuestion] = useState("");
  const [loading, setLoading] = useState(false);
  const [consent, setConsent] = useState(false);
  const [error, setError] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);

  const bottomRef = useRef<HTMLDivElement>(null);
  const busy = useRef(false);

  useEffect(() => {
    if (open) {
      bottomRef.current?.scrollIntoView({
        behavior: "smooth",
      });
    }
  }, [messages, loading, open]);

  const send = async (value: string) => {
    const text = value.trim();

    if (!consent) {
      setError("Confirme o envio das perguntas ao Gemini.");
      return;
    }

    if (!text || busy.current) return;

    busy.current = true;
    setLoading(true);
    setError("");
    setQuestion("");

    setMessages(current => [
      ...current,
      { role: "user", text },
    ]);

    try {
      const answer = await aiService.chat(
        text,
        page,
        consent
      );

      setMessages(current => [
        ...current,
        { role: "assistant", text: answer },
      ]);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Não foi possível consultar a IA."
      );

      setQuestion(text);
    } finally {
      busy.current = false;
      setLoading(false);
    }
  };

  return (
    <>
      {!open && (
        <button
          type="button"
          title="Abrir Hórus AI"
          aria-label="Abrir Hórus AI"
          onClick={() => setOpen(true)}
          className="fixed bottom-5 right-5 z-50 flex h-14 w-14 items-center justify-center rounded-full bg-indigo-600 text-white shadow-xl transition hover:bg-indigo-700"
        >
          <Sparkles size={25} />
        </button>
      )}

      {open && (
        <section
          aria-label="Assistente Hórus AI"
          className="card fixed bottom-4 right-4 z-[90] flex h-[640px] max-h-[85dvh] w-[calc(100%-2rem)] max-w-md flex-col overflow-hidden rounded-2xl border border-border-primary bg-bg-light shadow-2xl"
        >
          <header className="flex items-center gap-3 bg-indigo-600 p-4 text-white">
            <Sparkles size={26} />

            <div className="flex-1">
              <h2 className="font-bold">Hórus AI</h2>
              <p className="text-xs text-indigo-100">
                Powered by Google Gemini
              </p>
            </div>

            <button
              type="button"
              title="Limpar conversa"
              aria-label="Limpar conversa"
              disabled={loading}
              onClick={() => {
                setMessages([]);
                setError("");
              }}
            >
              <Trash2 size={17} />
            </button>

            <button
              type="button"
              title="Fechar"
              aria-label="Fechar assistente"
              onClick={() => setOpen(false)}
            >
              <X size={22} />
            </button>
          </header>

          <div className="flex-1 space-y-4 overflow-y-auto p-4">
            <div className="rounded-xl bg-indigo-500/10 p-3 text-sm text-text-primary">
              Olá! Sou o Hórus AI. Posso ajudar
              com produtos, preços, estoque,
              conversões e dúvidas sobre o PDV.
            </div>

            <label className="flex items-start gap-2 rounded-xl border border-border-primary p-3 text-xs text-text-secondary">
              <input
                type="checkbox"
                className="mt-1"
                checked={consent}
                disabled={loading}
                onChange={event =>
                  setConsent(event.target.checked)
                }
              />
              <span>
                Autorizo o envio das minhas perguntas
                ao Google Gemini. Não enviarei dados
                pessoais, notas fiscais completas,
                credenciais ou informações confidenciais.
              </span>
            </label>

            {!messages.length && (
              <div className="grid gap-2">
                {shortcuts.map(text => (
                  <button
                    key={text}
                    type="button"
                    disabled={loading || !consent}
                    onClick={() => void send(text)}
                    className="rounded-xl border border-border-primary p-3 text-left text-sm text-text-primary transition hover:border-indigo-500 disabled:opacity-50"
                  >
                    {text}
                  </button>
                ))}
              </div>
            )}

            {messages.map((message, index) => (
              <div
                key={index}
                className={
                  message.role === "user"
                    ? "ml-8 whitespace-pre-wrap break-words rounded-2xl bg-indigo-600 p-3 text-sm text-white"
                    : "mr-5 whitespace-pre-wrap break-words rounded-2xl bg-indigo-500/10 p-3 text-sm text-text-primary"
                }
              >
                {message.text}
              </div>
            ))}

            {loading && (
              <div className="flex items-center gap-2 text-sm text-text-secondary">
                <LoaderCircle
                  size={17}
                  className="animate-spin"
                />
                Consultando Gemini...
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="rounded-xl bg-red-500/10 p-3 text-sm text-red-500"
              >
                {error}
              </div>
            )}

            <div ref={bottomRef} />
          </div>

          <form
            className="border-t border-border-primary p-3"
            onSubmit={event => {
              event.preventDefault();
              void send(question);
            }}
          >
            <div className="flex items-end gap-2">
              <textarea
                rows={2}
                maxLength={2000}
                value={question}
                disabled={loading || !consent}
                onChange={event =>
                  setQuestion(event.target.value)
                }
                placeholder="Pergunte ao Hórus AI..."
                className="min-w-0 flex-1 resize-none rounded-xl border border-border-primary bg-transparent p-3 text-sm text-text-primary"
              />

              <button
                type="submit"
                aria-label="Enviar pergunta"
                disabled={
                  loading ||
                  !consent ||
                  !question.trim()
                }
                className="flex h-12 w-12 items-center justify-center rounded-xl bg-indigo-600 text-white disabled:opacity-40"
              >
                <Send size={19} />
              </button>
            </div>

            <p className="mt-2 text-center text-[10px] text-text-secondary">
              A IA pode cometer erros. Confira as informações.
            </p>
          </form>
        </section>
      )}
    </>
  );
}
