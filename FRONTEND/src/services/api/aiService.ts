import { apiRequest } from "./apiClient";

export const aiService = {
  async status() {
    const response = await apiRequest<{
      enabled: boolean;
      model: string;
    }>("/api/ai/status");

    return response.data;
  },

  async chat(
    question: string,
    page: string,
    consent: boolean
  ) {
    const response = await apiRequest<{
      answer: string;
    }>("/api/ai/chat", {
      method: "POST",
      body: JSON.stringify({
        question,
        page,
        consent,
      }),
    });

    if (!response.data?.answer)
      throw new Error("Resposta não recebida.");

    return response.data.answer;
  },
};
