/**
 * Arquivo: API/NETCORE/Repositories/DatabaseAccess/ProdutoAB.cs
 * Objetivo: concentra comandos SQL e persistência de cadastro, estoque e manutenção de produtos.
 * Entradas esperadas: recebe conexão configurada, parâmetros normalizados e executa leitura/escrita no SQL Server.
 */
using HORUSPDV_API.Repositories.DataAccess;
using Npgsql;

namespace HORUSPDV_API.Repositories.DatabaseAccess;

public class ProdutoAB(Connection connection)
{
    public async Task<List<ProdutoAD>> ListarAsync(string companyId)
    {
        const string sql = """
            SELECT Id, ProductImageUrl, ProductImageName, ProductName, ProductCode, ProductSupplier,
                   ProductDescription, ProductUnit, ProductQnt, ProductUnitPrice, ProductSalePrice, TotalPriceOnProduct
            FROM Produtos
            WHERE CompanyId = @CompanyId
            ORDER BY ProductName;
            """;

        await using var db = await connection.OpenConnectionAsync();
        await using var command = new NpgsqlCommand(sql, db);
        command.Parameters.AddWithValue("@CompanyId", companyId);
        await using var reader = await command.ExecuteReaderAsync();
        var rows = new List<ProdutoAD>();
        while (await reader.ReadAsync())
        {
            rows.Add(Map(reader));
        }

        return rows;
    }

    // Lista produtos para o PDV sem transferir imagens Base64.
    public async Task<List<ProdutoAD>> ListarPdvAsync(string companyId)
    {
        const string sql = """
            SELECT Id,
                   ''::text AS ProductImageUrl,
                   ''::text AS ProductImageName,
                   ProductName, ProductCode, ProductSupplier,
                   ProductDescription, ProductUnit, ProductQnt,
                   ProductUnitPrice, ProductSalePrice, TotalPriceOnProduct
            FROM Produtos
            WHERE CompanyId = @CompanyId
            ORDER BY ProductName;
            """;

        await using var db = await connection.OpenConnectionAsync();
        await using var command = new NpgsqlCommand(sql, db);
        command.Parameters.AddWithValue("@CompanyId", companyId);

        await using var reader = await command.ExecuteReaderAsync();
        var rows = new List<ProdutoAD>();

        while (await reader.ReadAsync())
        {
            rows.Add(Map(reader));
        }

        return rows;
    }

    public async Task<ProdutoAD?> ObterAsync(string companyId, string id)
    {
        const string sql = """
            SELECT Id, ProductImageUrl, ProductImageName, ProductName, ProductCode, ProductSupplier,
                   ProductDescription, ProductUnit, ProductQnt, ProductUnitPrice, ProductSalePrice, TotalPriceOnProduct
            FROM Produtos
            WHERE Id = @Id AND CompanyId = @CompanyId;
            """;

        await using var db = await connection.OpenConnectionAsync();
        await using var command = new NpgsqlCommand(sql, db);
        command.Parameters.AddWithValue("@CompanyId", companyId);
        command.Parameters.AddWithValue("@Id", id);
        await using var reader = await command.ExecuteReaderAsync();
        return await reader.ReadAsync() ? Map(reader) : null;
    }

    public async Task<ProdutoAD> SalvarAsync(
        string companyId,
        ProdutoAD product,
        ProdutoHistoricoAD? history = null
    )
    {
        var supplierId = await ResolveSupplierIdAsync(companyId, product.ProductSupplier);
        const string sql = """
            WITH updated AS (
            UPDATE Produtos
                   SET ProductImageUrl = @ProductImageUrl,
                       ProductImageName = @ProductImageName,
                       ProductName = @ProductName,
                       ProductCode = @ProductCode,
                       ProductSupplier = @ProductSupplier,
                       SupplierId = @SupplierId,
                        ProductDescription = @ProductDescription,
                        ProductUnit = @ProductUnit,
                        ProductQnt = @ProductQnt,
                       ProductUnitPrice = @ProductUnitPrice,
                       ProductSalePrice = @ProductSalePrice,
                       TotalPriceOnProduct = @TotalPriceOnProduct
                 WHERE Id = @Id AND CompanyId = @CompanyId
            RETURNING 1
            )
            INSERT INTO Produtos
                    (Id, CompanyId, ProductImageUrl, ProductImageName, ProductName, ProductCode, ProductSupplier, SupplierId,
                     ProductDescription, ProductUnit, ProductQnt, ProductUnitPrice, ProductSalePrice, TotalPriceOnProduct)
            SELECT
            @Id, @CompanyId, @ProductImageUrl, @ProductImageName, @ProductName, @ProductCode, @ProductSupplier, @SupplierId,
                     @ProductDescription, @ProductUnit, @ProductQnt, @ProductUnitPrice, @ProductSalePrice, @TotalPriceOnProduct
            WHERE NOT EXISTS (SELECT 1 FROM updated);
            """;

        await using var db = await connection.OpenConnectionAsync();
        await using var transaction =
            (NpgsqlTransaction)await db.BeginTransactionAsync();

        try
        {
            await using var command =
                new NpgsqlCommand(sql, db, transaction);

            command.Parameters.AddWithValue("@CompanyId", companyId);
            AddParameters(command, product, supplierId);

            await command.ExecuteNonQueryAsync();

            if (history is not null)
            {
                await RegistrarHistoricoAsync(
                    db,
                    transaction,
                    history
                );
            }

            await transaction.CommitAsync();

            return product;
        }
        catch
        {
            await transaction.RollbackAsync();
            throw;
        }
    }


    public async Task<int> ImportarNotaAsync(
        string companyId,
        string userId,
        string userName,
        string userRole,
        string requestId,
        string ip,
        HORUSPDV_API.Models.Requests.ProdutoImportacaoRequest request)
    {
        var br = System.Globalization.CultureInfo.GetCultureInfo("pt-BR");
        var inv = System.Globalization.CultureInfo.InvariantCulture;

        string Money(decimal value) => value.ToString("N2", br);
        string Qty(decimal value) => value.ToString("0.###", inv);

        if (!System.Text.RegularExpressions.Regex.IsMatch(
            request.ChaveNota ?? "", @"^\d{44}$"))
            throw new InvalidOperationException("Chave da nota fiscal inválida.");

        if (request.Items.Count == 0 || request.Items.Count > 1000)
            throw new InvalidOperationException("Quantidade de itens inválida.");

        string Digits(string? value) =>
            System.Text.RegularExpressions.Regex.Replace(
                value ?? "", "[^0-9]", "");

        string Limit(string? value, int max)
        {
            var result = (value ?? "").Trim();

            if (result.Length > max)
                throw new InvalidOperationException(
                    "Um campo do fornecedor excede o tamanho permitido."
                );

            return result;
        }

        var supplierName = Limit(request.Fornecedor, 180);
        var noteKey = request.ChaveNota ?? "";
        var supplierCnpj = noteKey.Substring(6, 14);
        var recipientCnpj = Digits(request.DestinatarioCnpj);
        var supplierData = request.FornecedorDados;

        if (recipientCnpj.Length != 14)
            throw new InvalidOperationException(
                "CNPJ do destinatário inválido."
            );

        if (supplierData is not null &&
            Digits(supplierData.Cnpj) != supplierCnpj)
            throw new InvalidOperationException(
                "CNPJ do fornecedor não corresponde à chave da NF-e."
            );

        if (supplierCnpj == recipientCnpj)
            throw new InvalidOperationException(
                "Emitente e destinatário possuem o mesmo CNPJ."
            );

        if (request.Items.GroupBy(
                x => x.Code.Trim(),
                StringComparer.OrdinalIgnoreCase
            ).Any(g => g.Count() > 1))
            throw new InvalidOperationException(
                "Existem códigos repetidos na importação."
            );

        await using var db = await connection.OpenConnectionAsync();
        await using var tx = await db.BeginTransactionAsync();

        try
        {
            await using var invoice = new NpgsqlCommand(
                """
                INSERT INTO ProdutoImportacoes
                    (CompanyId, ChaveNota, UserId)
                VALUES (@CompanyId, @ChaveNota, @UserId)
                ON CONFLICT (CompanyId, ChaveNota) DO NOTHING;
                """, db, tx);

            invoice.Parameters.AddWithValue("CompanyId", companyId);
            invoice.Parameters.AddWithValue("ChaveNota", request.ChaveNota ?? "");
            invoice.Parameters.AddWithValue("UserId", userId);

            if (await invoice.ExecuteNonQueryAsync() == 0)
                throw new InvalidOperationException(
                    "Esta nota fiscal já foi importada nesta empresa."
                );


            // O CompanyId vem exclusivamente da sessão autenticada.
            // O CNPJ serve apenas para validar o destinatário da nota.
            await using var company = new NpgsqlCommand(
                """
                SELECT Cnpj
                FROM Empresas
                WHERE Id = @CompanyId
                FOR UPDATE;
                """, db, tx);

            company.Parameters.AddWithValue(
                "CompanyId", companyId);

            var companyCnpj = Digits(
                (await company.ExecuteScalarAsync())?.ToString()
            );

            if (companyCnpj != recipientCnpj &&
                !request.ConfirmarDestinatarioDiferente)
                throw new InvalidOperationException(
                    "O CNPJ do destinatário é diferente da empresa atual. Confirme a autorização de importação."
                );

            // Localiza o fornecedor pelo CNPJ normalizado.
            await using var supplier = new NpgsqlCommand(
                """
                SELECT Id, FantasyName, CompanyName
                FROM Fornecedores
                WHERE CompanyId = @CompanyId
                  AND REGEXP_REPLACE(
                    Cnpj, '[^0-9]', '', 'g'
                  ) = @Cnpj
                FOR UPDATE;
                """, db, tx);

            supplier.Parameters.AddWithValue(
                "CompanyId", companyId);

            supplier.Parameters.AddWithValue(
                "Cnpj", supplierCnpj);

            string? supplierId = null;

            await using (var reader =
                await supplier.ExecuteReaderAsync())
            {
                if (await reader.ReadAsync())
                {
                    supplierId = reader.GetString(0);

                    var fantasyName = reader.GetString(1);
                    var companyName = reader.GetString(2);

                    supplierName =
                        string.IsNullOrWhiteSpace(fantasyName)
                        ? companyName
                        : fantasyName;

                    if (await reader.ReadAsync())
                        throw new InvalidOperationException(
                            "Existem fornecedores duplicados com este CNPJ."
                        );
                }
            }

            // Fornecedor ainda não cadastrado.
            if (supplierId is null)
            {
                var companyName = Limit(
                    supplierData?.CompanyName ?? supplierName, 180);

                var fantasyName = Limit(
                    supplierData?.FantasyName, 180);

                if (string.IsNullOrWhiteSpace(fantasyName))
                    fantasyName = companyName;

                if (companyName.Length < 3)
                    throw new InvalidOperationException(
                        "Informe a razão social do fornecedor ou utilize o XML."
                    );

                supplierId = $"fo-{Guid.NewGuid():N}";
                supplierName = fantasyName;

                var formattedCnpj =
                    $"{supplierCnpj[..2]}." +
                    $"{supplierCnpj.Substring(2, 3)}." +
                    $"{supplierCnpj.Substring(5, 3)}/" +
                    $"{supplierCnpj.Substring(8, 4)}-" +
                    supplierCnpj.Substring(12, 2);

                await using var createSupplier = new NpgsqlCommand(
                    """
                    INSERT INTO Fornecedores
                    (
                        Id, CompanyId, CompanyName, FantasyName,
                        Cnpj, StateRegistration, Cep, City,
                        State, Address, Neighborhood,
                        StreetComplement, Number,
                        Telephone, Email
                    )
                    VALUES
                    (
                        @Id, @CompanyId, @CompanyName, @FantasyName,
                        @Cnpj, @StateRegistration, @Cep, @City,
                        @State, @Address, @Neighborhood,
                        @StreetComplement, @Number,
                        @Telephone, @Email
                    );
                    """, db, tx);

                createSupplier.Parameters.AddWithValue(
                    "Id", supplierId);

                createSupplier.Parameters.AddWithValue(
                    "CompanyId", companyId);

                createSupplier.Parameters.AddWithValue(
                    "CompanyName", companyName);

                createSupplier.Parameters.AddWithValue(
                    "FantasyName", fantasyName);

                createSupplier.Parameters.AddWithValue(
                    "Cnpj", formattedCnpj);

                createSupplier.Parameters.AddWithValue(
                    "StateRegistration",
                    Limit(supplierData?.StateRegistration, 60));

                createSupplier.Parameters.AddWithValue(
                    "Cep", Limit(supplierData?.Cep, 20));

                createSupplier.Parameters.AddWithValue(
                    "City", Limit(supplierData?.City, 120));

                createSupplier.Parameters.AddWithValue(
                    "State", Limit(supplierData?.State, 2));

                createSupplier.Parameters.AddWithValue(
                    "Address", Limit(supplierData?.Address, 180));

                createSupplier.Parameters.AddWithValue(
                    "Neighborhood",
                    Limit(supplierData?.Neighborhood, 120));

                createSupplier.Parameters.AddWithValue(
                    "StreetComplement",
                    Limit(supplierData?.StreetComplement, 180));

                createSupplier.Parameters.AddWithValue(
                    "Number", Limit(supplierData?.Number, 30));

                createSupplier.Parameters.AddWithValue(
                    "Telephone", Limit(supplierData?.Telephone, 30));

                createSupplier.Parameters.AddWithValue(
                    "Email", Limit(supplierData?.Email, 180));

                await createSupplier.ExecuteNonQueryAsync();
            }

            foreach (var item in request.Items.OrderBy(
                x => x.Code, StringComparer.OrdinalIgnoreCase))
            {
                var code = item.Code.Trim();
                var name = item.Name.Trim();

                if (code.Length == 0 || code.Length > 80 ||
                    name.Length < 3 || name.Length > 180 ||
                    item.Quantity <= 0 || item.Cost <= 0 ||
                    decimal.Round(item.Cost, 2) <= 0 ||
                    decimal.Round(item.Quantity, 3) != item.Quantity)
                    throw new InvalidOperationException(
                        $"Dados inválidos para o produto {name}."
                    );

                if (item.Unit is not ("unidade" or "kg" or "g" or "mg"))
                    throw new InvalidOperationException(
                        $"Unidade inválida: {name}."
                    );

                if (item.Unit == "unidade" &&
                    decimal.Truncate(item.Quantity) != item.Quantity)
                    throw new InvalidOperationException(
                        $"Quantidade fracionada inválida: {name}."
                    );

                await using var select = new NpgsqlCommand(
                    """
                    SELECT Id, ProductName, ProductCode, ProductUnit,
                           ProductQnt, ProductUnitPrice, ProductSalePrice
                    FROM Produtos
                    WHERE CompanyId = @CompanyId
                      AND LOWER(ProductCode) = LOWER(@Code)
                    FOR UPDATE;
                    """, db, tx);

                select.Parameters.AddWithValue("CompanyId", companyId);
                select.Parameters.AddWithValue("Code", code);

                string? id = null;
                string oldQty = "0";
                string oldCost = "0,00";
                string oldSale = "0,00";
                string oldUnit = "";
                string oldName = name;
                string oldCode = code;

                await using (var reader = await select.ExecuteReaderAsync())
                {
                    if (await reader.ReadAsync())
                    {
                        id = reader.GetString(0);
                        oldName = reader.GetString(1);
                        oldCode = reader.GetString(2);
                        oldUnit = reader.GetString(3);
                        oldQty = reader.GetString(4);
                        oldCost = reader.GetString(5);
                        oldSale = reader.GetString(6);

                        if (await reader.ReadAsync())
                            throw new InvalidOperationException(
                                $"Código ambíguo: {code}."
                            );
                    }
                }

                if (id is not null)
                {
                    if (oldUnit != item.Unit)
                        throw new InvalidOperationException(
                            $"Unidade diferente da cadastrada: {name}."
                        );

                    if (!decimal.TryParse(
                            oldQty.Replace(",", "."),
                            System.Globalization.NumberStyles.Number,
                            inv, out var currentQty) ||
                        !decimal.TryParse(
                            oldCost,
                            System.Globalization.NumberStyles.Number,
                            br, out var currentCost))
                        throw new InvalidOperationException(
                            $"Estoque ou custo inválido: {oldName}."
                        );

                    var nextQty = currentQty + item.Quantity;

                    await using var update = new NpgsqlCommand(
                        """
                        UPDATE Produtos
                        SET ProductQnt = @Quantity,
                            TotalPriceOnProduct = @Total
                        WHERE CompanyId = @CompanyId AND Id = @Id;
                        """, db, tx);

                    update.Parameters.AddWithValue("Quantity", Qty(nextQty));
                    update.Parameters.AddWithValue("Total", Money(nextQty * currentCost));
                    update.Parameters.AddWithValue("CompanyId", companyId);
                    update.Parameters.AddWithValue("Id", id);

                    await update.ExecuteNonQueryAsync();

                    await RegistrarHistoricoAsync(db, tx, new ProdutoHistoricoAD
                    {
                        Id = $"ph-{Guid.NewGuid():N}",
                        CompanyId = companyId,
                        ProductId = id,
                        ProductCode = oldCode,
                        ProductName = oldName,
                        UserId = userId,
                        UserName = userName,
                        UserRole = userRole,
                        ProductQntAntes = oldQty,
                        ProductQntDepois = Qty(nextQty),
                        ProductUnitPriceAntes = oldCost,
                        ProductUnitPriceDepois = oldCost,
                        ProductSalePriceAntes = oldSale,
                        ProductSalePriceDepois = oldSale,
                        ChangedFields = "ProductQnt",
                        RequestId = requestId,
                        Ip = ip
                    });
                }
                else
                {
                    if (item.SalePrice <= 0 ||
                        decimal.Round(item.SalePrice, 2) <= 0)
                        throw new InvalidOperationException(
                            $"Informe o preço de venda de {name}."
                        );

                    if (supplierId is null)
                        throw new InvalidOperationException(
                            "Selecione um fornecedor cadastrado."
                        );

                    id = $"pr-{Guid.NewGuid():N}";

                    await using var insert = new NpgsqlCommand(
                        """
                        INSERT INTO Produtos
                        (Id, CompanyId, ProductName, ProductCode,
                         ProductSupplier, SupplierId, ProductUnit,
                         ProductQnt, ProductUnitPrice,
                         ProductSalePrice, TotalPriceOnProduct)
                        VALUES
                        (@Id, @CompanyId, @Name, @Code,
                         @Supplier, @SupplierId, @Unit,
                         @Quantity, @Cost, @SalePrice, @Total);
                        """, db, tx);

                    insert.Parameters.AddWithValue("Id", id);
                    insert.Parameters.AddWithValue("CompanyId", companyId);
                    insert.Parameters.AddWithValue("Name", name);
                    insert.Parameters.AddWithValue("Code", code);
                    insert.Parameters.AddWithValue("Supplier", supplierName);
                    insert.Parameters.AddWithValue("SupplierId", supplierId);
                    insert.Parameters.AddWithValue("Unit", item.Unit);
                    insert.Parameters.AddWithValue("Quantity", Qty(item.Quantity));
                    insert.Parameters.AddWithValue("Cost", Money(item.Cost));
                    insert.Parameters.AddWithValue("SalePrice", Money(item.SalePrice));
                    insert.Parameters.AddWithValue("Total",
                        Money(item.Quantity * decimal.Round(item.Cost, 2)));

                    await insert.ExecuteNonQueryAsync();

                    await RegistrarHistoricoAsync(db, tx, new ProdutoHistoricoAD
                    {
                        Id = $"ph-{Guid.NewGuid():N}",
                        CompanyId = companyId,
                        ProductId = id,
                        ProductCode = code,
                        ProductName = name,
                        UserId = userId,
                        UserName = userName,
                        UserRole = userRole,
                        ProductQntAntes = "0",
                        ProductQntDepois = Qty(item.Quantity),
                        ProductUnitPriceAntes = "0,00",
                        ProductUnitPriceDepois = Money(item.Cost),
                        ProductSalePriceAntes = "0,00",
                        ProductSalePriceDepois = Money(item.SalePrice),
                        ChangedFields = "ProductQnt,ProductUnitPrice,ProductSalePrice",
                        RequestId = requestId,
                        Ip = ip
                    });
                }
            }

            await tx.CommitAsync();
            return request.Items.Count;
        }
        catch
        {
            await tx.RollbackAsync();
            throw;
        }
    }

    private static async Task RegistrarHistoricoAsync(
        NpgsqlConnection db,
        NpgsqlTransaction transaction,
        ProdutoHistoricoAD history
    )
    {
        const string sql = """
            INSERT INTO ProdutoHistorico
            (
                Id,
                CompanyId,
                ProductId,
                ProductCode,
                ProductName,
                UserId,
                UserName,
                UserRole,
                ProductQntAntes,
                ProductQntDepois,
                ProductUnitPriceAntes,
                ProductUnitPriceDepois,
                ProductSalePriceAntes,
                ProductSalePriceDepois,
                ChangedFields,
                RequestId,
                Ip
            )
            VALUES
            (
                @Id,
                @CompanyId,
                @ProductId,
                @ProductCode,
                @ProductName,
                @UserId,
                @UserName,
                @UserRole,
                @ProductQntAntes,
                @ProductQntDepois,
                @ProductUnitPriceAntes,
                @ProductUnitPriceDepois,
                @ProductSalePriceAntes,
                @ProductSalePriceDepois,
                @ChangedFields,
                @RequestId,
                @Ip
            );
            """;

        await using var command =
            new NpgsqlCommand(sql, db, transaction);

        command.Parameters.AddWithValue("@Id", history.Id);
        command.Parameters.AddWithValue("@CompanyId", history.CompanyId);

        command.Parameters.AddWithValue("@ProductId", history.ProductId);
        command.Parameters.AddWithValue("@ProductCode", history.ProductCode);
        command.Parameters.AddWithValue("@ProductName", history.ProductName);

        command.Parameters.AddWithValue("@UserId", history.UserId);
        command.Parameters.AddWithValue("@UserName", history.UserName);
        command.Parameters.AddWithValue("@UserRole", history.UserRole);

        command.Parameters.AddWithValue(
            "@ProductQntAntes",
            history.ProductQntAntes
        );
        command.Parameters.AddWithValue(
            "@ProductQntDepois",
            history.ProductQntDepois
        );

        command.Parameters.AddWithValue(
            "@ProductUnitPriceAntes",
            history.ProductUnitPriceAntes
        );
        command.Parameters.AddWithValue(
            "@ProductUnitPriceDepois",
            history.ProductUnitPriceDepois
        );

        command.Parameters.AddWithValue(
            "@ProductSalePriceAntes",
            history.ProductSalePriceAntes
        );
        command.Parameters.AddWithValue(
            "@ProductSalePriceDepois",
            history.ProductSalePriceDepois
        );

        command.Parameters.AddWithValue(
            "@ChangedFields",
            history.ChangedFields
        );

        command.Parameters.AddWithValue(
            "@RequestId",
            history.RequestId
        );

        command.Parameters.AddWithValue(
            "@Ip",
            history.Ip
        );

        await command.ExecuteNonQueryAsync();
    }

    public async Task<bool> ExcluirAsync(string companyId, string id)
    {
        await using var db = await connection.OpenConnectionAsync();
        await using var command = new NpgsqlCommand("DELETE FROM Produtos WHERE Id = @Id AND CompanyId = @CompanyId;", db);
        command.Parameters.AddWithValue("@CompanyId", companyId);
        command.Parameters.AddWithValue("@Id", id);
        return await command.ExecuteNonQueryAsync() > 0;
    }

    public async Task BaixarEstoqueAsync(IEnumerable<(string ProductCode, int Quantity)> items)
    {
        var groupedItems = items
            .GroupBy(item => item.ProductCode.Trim(), StringComparer.OrdinalIgnoreCase)
            .Select(group => new { ProductCode = group.Key, Quantity = group.Sum(item => item.Quantity) })
            .ToList();

        await using var db = await connection.OpenConnectionAsync();
        await using var transaction = (NpgsqlTransaction)await db.BeginTransactionAsync();

        try
        {
            // Agrupa itens repetidos antes do bloqueio pessimista para baixar estoque uma única vez por produto.
            foreach (var item in groupedItems)
            {
                if (item.Quantity <= 0)
                {
                    throw new InvalidOperationException("Quantidade da venda deve ser maior que zero.");
                }

                await using var select = new NpgsqlCommand(
                    """
                    SELECT Id, ProductName, ProductQnt, ProductUnitPrice
                    FROM Produtos WITH (UPDLOCK, ROWLOCK)
                    WHERE ProductCode = @ProductCode;
                    """,
                    db,
                    transaction);
                select.Parameters.AddWithValue("@ProductCode", item.ProductCode);
                await using var reader = await select.ExecuteReaderAsync();
                if (!await reader.ReadAsync())
                {
                    throw new InvalidOperationException($"Produto {item.ProductCode} não encontrado.");
                }

                var productId = ReadString(reader, "Id");
                var productName = ReadString(reader, "ProductName");
                var currentStock = ParseInt(ReadString(reader, "ProductQnt"));
                var unitPrice = ReadString(reader, "ProductUnitPrice");
                await reader.CloseAsync();

                if (currentStock < item.Quantity)
                {
                    throw new InvalidOperationException(
                        $"Estoque insuficiente para {productName}. Disponível: {currentStock}.");
                }

                var nextStock = currentStock - item.Quantity;
                await using var update = new NpgsqlCommand(
                    """
                    UPDATE Produtos
                       SET ProductQnt = @ProductQnt,
                           TotalPriceOnProduct = @TotalPriceOnProduct
                     WHERE Id = @Id;
                    """,
                    db,
                    transaction);
                update.Parameters.AddWithValue("@ProductQnt", nextStock.ToString());
                update.Parameters.AddWithValue("@TotalPriceOnProduct", CalculateTotal(unitPrice, nextStock));
                update.Parameters.AddWithValue("@Id", productId);
                await update.ExecuteNonQueryAsync();
            }

            await transaction.CommitAsync();
        }
        catch
        {
            await transaction.RollbackAsync();
            throw;
        }
    }

    private async Task<string?> ResolveSupplierIdAsync(string companyId, string supplierName)
    {
        const string sql = """
            SELECT Id
            FROM Fornecedores
            WHERE CompanyId = @CompanyId AND (FantasyName = @Name OR CompanyName = @Name)
            LIMIT 1;
            """;

        await using var db = await connection.OpenConnectionAsync();
        await using var command = new NpgsqlCommand(sql, db);
        command.Parameters.AddWithValue("@CompanyId", companyId);
        command.Parameters.AddWithValue("@Name", supplierName);
        var result = await command.ExecuteScalarAsync();
        return result as string;
    }

    private static void AddParameters(NpgsqlCommand command, ProdutoAD product, string? supplierId)
    {
        command.Parameters.AddWithValue("@Id", product.Id);
        command.Parameters.AddWithValue("@ProductImageUrl", product.ProductImageUrl);
        command.Parameters.AddWithValue("@ProductImageName", product.ProductImageName);
        command.Parameters.AddWithValue("@ProductName", product.ProductName);
        command.Parameters.AddWithValue("@ProductCode", product.ProductCode);
        command.Parameters.AddWithValue("@ProductSupplier", product.ProductSupplier);
        command.Parameters.AddWithValue("@SupplierId", supplierId is null ? DBNull.Value : supplierId);
        command.Parameters.AddWithValue("@ProductDescription", product.ProductDescription);
        command.Parameters.AddWithValue("@ProductUnit", product.ProductUnit);
        command.Parameters.AddWithValue("@ProductQnt", product.ProductQnt);
        command.Parameters.AddWithValue("@ProductUnitPrice", product.ProductUnitPrice);
        command.Parameters.AddWithValue("@ProductSalePrice", product.ProductSalePrice);
        command.Parameters.AddWithValue("@TotalPriceOnProduct", product.TotalPriceOnProduct);
    }

    private static ProdutoAD Map(NpgsqlDataReader source) => new()
    {
        Id = ReadString(source, "Id"),
        ProductImageUrl = ReadString(source, "ProductImageUrl"),
        ProductImageName = ReadString(source, "ProductImageName"),
        ProductName = ReadString(source, "ProductName"),
        ProductCode = ReadString(source, "ProductCode"),
        ProductSupplier = ReadString(source, "ProductSupplier"),
        ProductDescription = ReadString(source, "ProductDescription"),
        ProductUnit = ReadString(source, "ProductUnit"),
        ProductQnt = ReadString(source, "ProductQnt"),
        ProductUnitPrice = ReadString(source, "ProductUnitPrice"),
        ProductSalePrice = ReadString(source, "ProductSalePrice"),
        TotalPriceOnProduct = ReadString(source, "TotalPriceOnProduct")
    };

    private static string ReadString(NpgsqlDataReader reader, string name)
    {
        var ordinal = reader.GetOrdinal(name);
        return reader.IsDBNull(ordinal) ? string.Empty : reader.GetString(ordinal);
    }

    private static int ParseInt(string value)
        => int.TryParse(value, out var parsed) ? parsed : 0;

    private static string CalculateTotal(string unitPrice, int quantity)
    {
        var normalized = unitPrice.Replace(".", "").Replace(",", ".");
        if (!decimal.TryParse(
                normalized,
                System.Globalization.NumberStyles.Number,
                System.Globalization.CultureInfo.InvariantCulture,
                out var parsed))
        {
            return "0,00";
        }

        return (parsed * quantity).ToString("N2", new System.Globalization.CultureInfo("pt-BR"));
    }
}
