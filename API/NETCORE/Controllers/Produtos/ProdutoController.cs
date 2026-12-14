/**
 * Arquivo: API/NETCORE/Controllers/Produtos/ProdutoController.cs
 * Objetivo: expõe endpoints HTTP de cadastro, estoque e manutenção de produtos e padroniza respostas para o frontend.
 * Entradas esperadas: recebe requisições REST, valida dados básicos e delega regras para serviços/repositórios.
 */
using HORUSPDV_API.Models.Produtos;
using HORUSPDV_API.Models.Requests;
using HORUSPDV_API.Models.Response;
using HORUSPDV_API.Services.Produtos;
using HORUSPDV_API.Services.Security;
using Microsoft.AspNetCore.Mvc;

namespace HORUSPDV_API.Controllers.Produtos;

[ApiController]
[Route("api/[controller]")]
public class ProdutoController(
    IProdutoService produtoService,
    HORUSPDV_API.Repositories.DatabaseAccess.ProdutoAB produtoAB,
    HorusSecurityOptions securityOptions
) : ControllerBase
{
    [HttpGet]
    [ProducesResponseType(typeof(ApiResponse<List<ProdutoModel>>), StatusCodes.Status200OK)]
    public async Task<IActionResult> Listar()
    {
        var currentUser = GetCurrentUser();
        if (currentUser is null) return Unauthorized(new ApiResponse<List<ProdutoModel>> { Success = false, Message = "Sessão não encontrada." });
        var data = await produtoService.ListarAsync(currentUser.CompanyId);
        return Ok(new ApiResponse<List<ProdutoModel>>
        {
            Success = true,
            Message = "Produtos obtidos com sucesso.",
            Data = data
        });
    }

    [HttpGet("pdv")]
    [ProducesResponseType(typeof(ApiResponse<List<ProdutoModel>>), StatusCodes.Status200OK)]
    public async Task<IActionResult> ListarPdv()
    {
        var currentUser = GetCurrentUser();

        if (currentUser is null)
        {
            return Unauthorized(new ApiResponse<List<ProdutoModel>>
            {
                Success = false,
                Message = "Sessão não encontrada."
            });
        }

        var data = await produtoService.ListarPdvAsync(currentUser.CompanyId);

        return Ok(new ApiResponse<List<ProdutoModel>>
        {
            Success = true,
            Message = "Produtos do PDV obtidos com sucesso.",
            Data = data
        });
    }

    [HttpPost]
    [ProducesResponseType(typeof(ApiResponse<ProdutoModel>), StatusCodes.Status201Created)]
    [ProducesResponseType(typeof(ApiResponse<ProdutoModel>), StatusCodes.Status400BadRequest)]
    public async Task<IActionResult> Criar([FromBody] ProdutoRequest request)
    {
        var currentUser = GetCurrentUser();
        if (currentUser is null) return Unauthorized(new ApiResponse<ProdutoModel> { Success = false, Message = "Sessão não encontrada." });
        try
        {
            var created = await produtoService.CriarAsync(currentUser.CompanyId, request);
            return StatusCode(StatusCodes.Status201Created, new ApiResponse<ProdutoModel>
            {
                Success = true,
                Message = "Produto criado com sucesso.",
                Data = created
            });
        }
        catch (InvalidOperationException ex)
        {
            return BadRequest(new ApiResponse<ProdutoModel> { Success = false, Message = ex.Message });
        }
    }

    [HttpPut("{id}")]
    [ProducesResponseType(typeof(ApiResponse<ProdutoModel>), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ApiResponse<ProdutoModel>), StatusCodes.Status404NotFound)]
    public async Task<IActionResult> Atualizar(string id, [FromBody] ProdutoRequest request)
    {
        var currentUser = GetCurrentUser();
        if (currentUser is null) return Unauthorized(new ApiResponse<ProdutoModel> { Success = false, Message = "Sessão não encontrada." });
        try
        {
            var updated = await produtoService.AtualizarAsync(
                currentUser.CompanyId,
                id,
                request,
                currentUser.Id,
                currentUser.Name,
                currentUser.Role,
                HttpContext.Items["RequestId"]?.ToString() ?? "",
                HorusClientIpResolver.Resolve(HttpContext, securityOptions)
            );
            if (updated is null)
            {
                return NotFound(new ApiResponse<ProdutoModel> { Success = false, Message = "Produto não encontrado." });
            }

            return Ok(new ApiResponse<ProdutoModel>
            {
                Success = true,
                Message = "Produto atualizado com sucesso.",
                Data = updated
            });
        }
        catch (InvalidOperationException ex)
        {
            return BadRequest(new ApiResponse<ProdutoModel> { Success = false, Message = ex.Message });
        }
    }

    [HttpDelete("{id}")]
    [ProducesResponseType(typeof(ApiResponse<object>), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ApiResponse<object>), StatusCodes.Status404NotFound)]
    public async Task<IActionResult> Excluir(string id)
    {
        var currentUser = GetCurrentUser();
        if (currentUser is null) return Unauthorized(new ApiResponse<object> { Success = false, Message = "Sessão não encontrada." });
        var removed = await produtoService.ExcluirAsync(currentUser.CompanyId, id);
        if (!removed)
        {
            return NotFound(new ApiResponse<object> { Success = false, Message = "Produto não encontrado." });
        }

        return Ok(new ApiResponse<object> { Success = true, Message = "Produto removido com sucesso." });
    }


    [HttpPost("importar-nota")]
    public async Task<IActionResult> ImportarNota(
        [FromBody] ProdutoImportacaoRequest request)
    {
        var user = GetCurrentUser();

        if (user is null)
            return Unauthorized();

        if (!string.Equals(
            user.Role?.Trim(),
            "administrador",
            StringComparison.OrdinalIgnoreCase))
            return StatusCode(403, new ApiResponse<object>
            {
                Success = false,
                Message = "Somente administradores podem importar estoque."
            });

        try
        {
            var count = await produtoAB.ImportarNotaAsync(
                user.CompanyId,
                user.Id,
                user.Name,
                user.Role ?? "",
                HttpContext.Items["RequestId"]?.ToString() ?? "",
                HorusClientIpResolver.Resolve(HttpContext, securityOptions),
                request
            );

            return Ok(new ApiResponse<int>
            {
                Success = true,
                Message = "Nota fiscal importada com sucesso.",
                Data = count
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
    }

    private AuthenticatedUser? GetCurrentUser()
        => HttpContext.Items["CurrentUser"] as AuthenticatedUser;
}
