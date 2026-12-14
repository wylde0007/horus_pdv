using HORUSPDV_API.Models.Response;
using HORUSPDV_API.Services.AI;
using HORUSPDV_API.Services.Security;
using Microsoft.AspNetCore.Mvc;

namespace HORUSPDV_API.Controllers.AI;

[ApiController]
[Route("api/ai")]
public class HorusAiController(
    HorusGeminiService gemini
) : ControllerBase
{
    private AuthenticatedUser? CurrentUser =>
        HttpContext.Items["CurrentUser"]
            as AuthenticatedUser;

    private bool IsAdmin =>
        string.Equals(
            CurrentUser?.Role?.Trim(),
            "administrador",
            StringComparison.OrdinalIgnoreCase
        );

    [HttpGet("status")]
    public IActionResult Status()
    {
        if (CurrentUser is null)
            return Unauthorized();

        if (!IsAdmin)
            return StatusCode(403);

        return Ok(new ApiResponse<object>
        {
            Success = true,
            Message = "Status do Hórus AI.",
            Data = new
            {
                enabled = gemini.Enabled,
                model = gemini.Model
            }
        });
    }

    [HttpPost("chat")]
    public async Task<IActionResult> Chat(
        [FromBody] HorusAiRequest request,
        CancellationToken ct)
    {
        var user = CurrentUser;

        if (user is null)
            return Unauthorized();

        if (!IsAdmin)
            return StatusCode(403);

        if (!request.Consent)
            return BadRequest(new ApiResponse<object>
            {
                Success = false,
                Message = "Confirme o envio da pergunta ao Gemini."
            });

        try
        {
            var answer = await gemini.AskAsync(
                user.CompanyId,
                request.Question ?? "",
                request.Page ?? "",
                ct
            );

            return Ok(new ApiResponse<object>
            {
                Success = true,
                Message = "Resposta gerada.",
                Data = new { answer }
            });
        }
        catch (InvalidOperationException ex)
        {
            return BadRequest(new ApiResponse<object>
            {
                Success = false,
                Message = ex.Message
            });
        }
        catch (HttpRequestException)
        {
            return StatusCode(503, new ApiResponse<object>
            {
                Success = false,
                Message = "Não foi possível comunicar com o Gemini."
            });
        }
        catch (OperationCanceledException)
            when (!ct.IsCancellationRequested)
        {
            return StatusCode(504, new ApiResponse<object>
            {
                Success = false,
                Message = "O Gemini demorou para responder."
            });
        }
    }
}

public sealed class HorusAiRequest
{
    public string? Question { get; set; }
    public string? Page { get; set; }
    public bool Consent { get; set; }
}
