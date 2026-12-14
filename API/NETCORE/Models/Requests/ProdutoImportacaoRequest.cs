namespace HORUSPDV_API.Models.Requests;

public class ProdutoImportacaoRequest
{
    public string ChaveNota { get; set; } = "";
    public string Fornecedor { get; set; } = "";
    public string DestinatarioCnpj { get; set; } = "";
    public bool ConfirmarDestinatarioDiferente { get; set; } = false;
    public FornecedorNotaImportacao? FornecedorDados { get; set; }
    public List<ProdutoImportacaoItem> Items { get; set; } = new();
}

public class ProdutoImportacaoItem
{
    public string Code { get; set; } = "";
    public string Name { get; set; } = "";
    public string Unit { get; set; } = "unidade";
    public decimal Quantity { get; set; }
    public decimal Cost { get; set; }
    public decimal SalePrice { get; set; }
}


public class FornecedorNotaImportacao
{
    public string Cnpj { get; set; } = "";
    public string CompanyName { get; set; } = "";
    public string FantasyName { get; set; } = "";
    public string StateRegistration { get; set; } = "";
    public string Cep { get; set; } = "";
    public string City { get; set; } = "";
    public string State { get; set; } = "";
    public string Address { get; set; } = "";
    public string Neighborhood { get; set; } = "";
    public string StreetComplement { get; set; } = "";
    public string Number { get; set; } = "";
    public string Telephone { get; set; } = "";
    public string Email { get; set; } = "";
}
