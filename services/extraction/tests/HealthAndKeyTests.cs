using System.Net;
using System.Net.Http.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;

namespace LabTrack.Extraction.Tests;

public sealed class HealthAndKeyTests : IClassFixture<WebApplicationFactory<Program>>
{
    private const string Key = "test-internal-key-123";
    private readonly WebApplicationFactory<Program> _factory;

    public HealthAndKeyTests(WebApplicationFactory<Program> factory)
    {
        _factory = factory.WithWebHostBuilder(b => b
            .UseSetting("EXTRACTION_API_KEY", Key)
            .UseSetting("APP_VERSION", "test"));
    }

    private sealed record Health(string Status, string Service, string Version);

    private sealed record ErrorBody(string Error);

    [Fact]
    public async Task Health_answers_ok_without_a_key()
    {
        using var client = _factory.CreateClient();

        var response = await client.GetAsync("/health");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<Health>();
        Assert.Equal(new Health("ok", "extraction-service", "test"), body);
    }

    [Fact]
    public async Task Response_carries_a_new_request_id_when_none_is_sent()
    {
        using var client = _factory.CreateClient();

        var response = await client.GetAsync("/health");

        var id = Assert.Single(response.Headers.GetValues("x-request-id"));
        Assert.True(Guid.TryParse(id, out _));
    }

    [Fact]
    public async Task Valid_incoming_request_id_is_kept()
    {
        using var client = _factory.CreateClient();
        using var request = new HttpRequestMessage(HttpMethod.Get, "/health");
        request.Headers.Add("x-request-id", "abc12345-trace");

        var response = await client.SendAsync(request);

        Assert.Equal("abc12345-trace", Assert.Single(response.Headers.GetValues("x-request-id")));
    }

    [Fact]
    public async Task Internal_path_without_key_is_rejected()
    {
        using var client = _factory.CreateClient();

        var response = await client.PostAsync("/v1/extract", content: null);

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
        Assert.Equal(new ErrorBody("unauthorized"), await response.Content.ReadFromJsonAsync<ErrorBody>());
    }

    [Fact]
    public async Task Internal_path_with_wrong_key_is_rejected()
    {
        using var client = _factory.CreateClient();
        client.DefaultRequestHeaders.Add("x-internal-key", "wrong-key");

        var response = await client.PostAsync("/v1/extract", content: null);

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    [Fact]
    public async Task Internal_path_with_right_key_passes_the_check()
    {
        using var client = _factory.CreateClient();
        client.DefaultRequestHeaders.Add("x-internal-key", Key);

        var response = await client.PostAsync("/v1/extract", content: null);

        // No extraction endpoint yet (stage 2): passing the key check lands on 404, not 401.
        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
    }

    [Fact]
    public async Task Service_fails_closed_when_the_key_is_not_configured()
    {
        using var factory = _factory.WithWebHostBuilder(b => b.UseSetting("EXTRACTION_API_KEY", ""));
        using var client = factory.CreateClient();

        var response = await client.PostAsync("/v1/extract", content: null);

        Assert.Equal(HttpStatusCode.ServiceUnavailable, response.StatusCode);
    }
}
