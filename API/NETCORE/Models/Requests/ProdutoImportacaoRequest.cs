namespace HORUSPDV_API.Models.Requests;

public class ProdutoImportacaoRequest
{
    public string ChaveNota { get; set; } = "";
    public string Fornecedor { get; set; } = "";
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
