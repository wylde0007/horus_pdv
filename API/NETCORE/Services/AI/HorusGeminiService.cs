using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.RegularExpressions;
using HORUSPDV_API.Repositories;
using Npgsql;

namespace HORUSPDV_API.Services.AI;

public sealed class HorusGeminiService(
    HttpClient http,
    IConfiguration config,
    Connection connection)
{
    public bool Enabled =>
        string.Equals(
            config["GEMINI_ENABLED"],
            "true",
            StringComparison.OrdinalIgnoreCase
        ) &&
        !string.IsNullOrWhiteSpace(
            config["GEMINI_API_KEY"]
        );

    public string Model =>
        config["GEMINI_MODEL"] ??
        "gemini-3.1-flash-lite";

    private int ReadLimit(string key, int fallback, int maximum)
    {
        return int.TryParse(config[key], out var value)
            ? Math.Clamp(value, 1, maximum)
            : fallback;
    }

    private async Task ReserveQuotaAsync(
        string companyId,
        CancellationToken ct)
    {
        var globalLimit = ReadLimit(
            "GEMINI_GLOBAL_DAILY_LIMIT", 100, 10000);

        var companyLimit = ReadLimit(
            "GEMINI_COMPANY_DAILY_LIMIT", 30, 1000);

        await using var db =
            await connection.OpenConnectionAsync();

        await using var tx =
            await db.BeginTransactionAsync(ct);

        async Task Reserve(string scope, int limit)
        {
            await using var command = new NpgsqlCommand(
                """
                INSERT INTO HorusAiUsage
                    (ScopeKey, UsageDay, RequestCount)
                VALUES
                    (@Scope, (NOW() AT TIME ZONE
                        'America/Los_Angeles')::date, 1)
                ON CONFLICT (ScopeKey, UsageDay)
                DO UPDATE SET
                    RequestCount =
                        HorusAiUsage.RequestCount + 1
                WHERE HorusAiUsage.RequestCount < @Limit
                RETURNING RequestCount;
                """, db, tx);

            command.Parameters.AddWithValue(
                "Scope", scope);

            command.Parameters.AddWithValue(
                "Limit", limit);

            var result =
                await command.ExecuteScalarAsync(ct);

            if (result is null)
                throw new InvalidOperationException(
                    "Limite diário do Hórus AI atingido."
                );
        }

        // Mesmo banco nos dois servidores Render.
        await Reserve("global", globalLimit);

        await Reserve(
            $"company:{companyId}", companyLimit);

        await tx.CommitAsync(ct);
    }

    public async Task<string> AskAsync(
        string companyId,
        string question,
        string page,
        CancellationToken ct)
    {
        if (!Enabled)
            throw new InvalidOperationException(
                "O Hórus AI ainda não está configurado."
            );

        question = question.Trim();

        if (question.Length < 2 ||
            question.Length > 2000)
            throw new InvalidOperationException(
                "A pergunta deve ter entre 2 e 2000 caracteres."
            );

        if (!Regex.IsMatch(Model, @"^[a-zA-Z0-9._-]+$"))
            throw new InvalidOperationException(
                "Modelo Gemini inválido."
            );

        // Bloqueia alguns formatos comuns de dados
        // pessoais antes de enviar ao provedor.
        if (Regex.IsMatch(question,
            @"\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b|" +
            @"\b\d{2}\.?\d{3}\.?\d{3}/?\d{4}-?\d{2}\b|" +
            @"[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}|" +
            @"\b\d{44}\b|-----BEGIN"))
            throw new InvalidOperationException(
                "Remova documentos pessoais, e-mails, " +
                "chaves fiscais e credenciais da pergunta."
            );

        var allowedPages = new HashSet<string>
        {
            "home",
            "cadastro-produto",
            "cadastro-fornecedor",
            "cadastro-cliente",
            "vendas",
            "historico-vendas",
            "relatorios",
            "estoque",
            "caixa",
            "compras",
            "configuracoes",
            "minha-empresa"
        };

        var safePage = allowedPages.Contains(page)
            ? page
            : "geral";

        const string instructions = """
            Você é o Hórus AI, assistente do sistema Hórus PDV.

            Responda em português brasileiro, de maneira
            objetiva, amigável e prática.

            Você auxilia pequenos comerciantes com:
            - cadastro de produtos e fornecedores;
            - vendas e controle de estoque;
            - formação de preços;
            - margem de lucro e markup;
            - compras e reposição;
            - interpretação de quantidades comerciais;
            - conversão de embalagens para unidades;
            - utilização geral de sistemas PDV.

            O Hórus permite importar XML de NF-e.
            Produtos existentes recebem reposição de estoque.
            Produtos novos precisam de preço de venda.
            Fornecedores podem ser identificados pelo CNPJ.

            Produtos por unidade exigem quantidades inteiras.
            Produtos vendidos por peso podem ter quantidade
            fracionada.

            Nunca invente a quantidade de peças de uma caixa.
            Se essa quantidade não for conhecida, solicite
            a informação ou explique como encontrá-la.

            Diferencie margem de lucro de markup.
            Considere os custos informados pelo usuário.

            Você trabalha com ferramentas do Hórus AI.

            Para consultar produtos, estoque, calcular margem
            de um produto cadastrado ou criar cartazes,
            utilize as ações abaixo.

            Quando o usuário solicitar uma dessas tarefas,
            responda APENAS com um objeto JSON válido,
            sem markdown, seguindo este formato:

            {
              "action": "poster",
              "product": "nome ou código do produto",
              "price": 2.19,
              "headline": "SUPER OFERTA"
            }

            Ações disponíveis:

            poster:
            Cria um cartaz promocional com produto e preço.
            O sistema consulta o cadastro e gera PNG e PDF.

            product:
            Consulta informações reais de um produto.

            stock:
            Exibe produtos e quantidades cadastradas.
            Use product vazio para uma consulta geral.

            margin:
            Calcula margem usando o custo cadastrado
            e o preço solicitado pelo usuário.

            Exemplos:

            {"action":"product","product":"Steak Seara"}

            {"action":"stock","product":""}

            {"action":"margin","product":"Steak Seara","price":2.19}

            {"action":"poster","product":"Steak Seara","price":2.19,
             "headline":"SUPER OFERTA"}

            Preços devem ser números positivos em reais.
            Não invente preços promocionais.
            Se não houver preço informado para um cartaz,
            omita price e o sistema permitirá informar.

            Não invente produtos, preços, fotos ou estoques.
            O sistema executará a consulta após sua resposta.

            Não encaminhe o usuário para Canva quando ele
            solicitar um cartaz. Utilize a ação poster.

            Para perguntas comuns, responda normalmente
            em português brasileiro.

            As ferramentas são somente de leitura e geração
            de materiais. Elas não alteram preços ou estoque.

            Não possui ferramentas para alterar produtos,
            preços, estoque, caixa, fornecedores ou vendas.

            Nunca afirme ter realizado operações no sistema.
            Não solicite senhas, chaves de API, CPF,
            documentos fiscais completos ou credenciais.

            Caso a pergunta exija dados não fornecidos,
            explique quais informações são necessárias.
            """;

        await ReserveQuotaAsync(companyId, ct);

        var payload = new
        {
            systemInstruction = new
            {
                parts = new[]
                {
                    new { text = instructions }
                }
            },

            contents = new[]
            {
                new
                {
                    role = "user",
                    parts = new[]
                    {
                        new
                        {
                            text =
                                $"Tela atual: {safePage}\n" +
                                $"Pergunta: {question}"
                        }
                    }
                }
            },

            generationConfig = new
            {
                temperature = 0.3,
                maxOutputTokens = 1200
            }
        };

        var url =
            "https://generativelanguage.googleapis.com/" +
            $"v1beta/models/{Model}:generateContent";

        using var request =
            new HttpRequestMessage(HttpMethod.Post, url);

        request.Headers.Add(
            "x-goog-api-key",
            config["GEMINI_API_KEY"]!
        );

        request.Content = JsonContent.Create(payload);

        using var response =
            await http.SendAsync(request, ct);

        if (response.StatusCode ==
            HttpStatusCode.TooManyRequests)
            throw new InvalidOperationException(
                "A franquia do Gemini foi atingida. " +
                "Tente novamente mais tarde."
            );

        if (response.StatusCode == HttpStatusCode.Forbidden ||
            response.StatusCode == HttpStatusCode.Unauthorized)
            throw new InvalidOperationException(
                "O Gemini não autorizou a chamada. " +
                "Confira a chave e a disponibilidade do plano gratuito."
            );

        if (response.StatusCode == HttpStatusCode.NotFound)
            throw new InvalidOperationException(
                "Modelo Gemini não encontrado. " +
                "Confira GEMINI_MODEL no Render."
            );

        if (!response.IsSuccessStatusCode)
            throw new InvalidOperationException(
                $"Gemini indisponível (HTTP {(int)response.StatusCode})."
            );

        using var json = JsonDocument.Parse(
            await response.Content.ReadAsStringAsync(ct)
        );

        if (!json.RootElement.TryGetProperty(
            "candidates", out var candidates) ||
            candidates.GetArrayLength() == 0)
            throw new InvalidOperationException(
                "O Gemini não retornou uma resposta."
            );

        var texts = new List<string>();

        foreach (var candidate in candidates.EnumerateArray())
        {
            if (!candidate.TryGetProperty(
                "content", out var content) ||
                !content.TryGetProperty(
                    "parts", out var parts))
                continue;

            foreach (var part in parts.EnumerateArray())
            {
                if (part.TryGetProperty("thought", out var thought)
                    && thought.ValueKind == JsonValueKind.True)
                    continue;

                if (part.TryGetProperty("text", out var text))
                    texts.Add(text.GetString() ?? "");
            }
        }

        var answer = string.Join("\n", texts).Trim();

        if (string.IsNullOrWhiteSpace(answer))
            throw new InvalidOperationException(
                "A IA não conseguiu gerar uma resposta."
            );

        return answer;
    }
}
