using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;

const string ServiceName = "extraction-service";
const string RequestIdHeader = "x-request-id";
const string InternalKeyHeader = "x-internal-key";

var builder = WebApplication.CreateBuilder(args);
builder.Logging.ClearProviders();
builder.Logging.AddJsonConsole(options =>
{
    options.UseUtcTimestamp = true;
    options.TimestampFormat = "yyyy-MM-ddTHH:mm:ss.fffZ ";
});

var app = builder.Build();
var version = app.Configuration["APP_VERSION"] ?? "dev";
var requestIdPattern = new Regex("^[A-Za-z0-9-]{8,64}$", RegexOptions.Compiled);

// Request id: keep a valid incoming one so a request can be followed across services.
app.Use(async (context, next) =>
{
    var incoming = context.Request.Headers[RequestIdHeader].ToString();
    var requestId = requestIdPattern.IsMatch(incoming) ? incoming : Guid.NewGuid().ToString();
    context.Response.Headers[RequestIdHeader] = requestId;
    context.TraceIdentifier = requestId;
    await next(context);
});

// Everything except /health is internal: only results-service, holding the shared key, may call it.
// If the key is not configured the service fails closed instead of running unprotected.
app.Use(async (context, next) =>
{
    if (context.Request.Path.Equals("/health", StringComparison.Ordinal))
    {
        await next(context);
        return;
    }

    var expected = app.Configuration["EXTRACTION_API_KEY"];
    if (string.IsNullOrEmpty(expected))
    {
        context.Response.StatusCode = StatusCodes.Status503ServiceUnavailable;
        await context.Response.WriteAsJsonAsync(new ErrorResponse("internal_key_not_configured"));
        return;
    }

    var provided = context.Request.Headers[InternalKeyHeader].ToString();
    if (!CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(provided), Encoding.UTF8.GetBytes(expected)))
    {
        context.Response.StatusCode = StatusCodes.Status401Unauthorized;
        await context.Response.WriteAsJsonAsync(new ErrorResponse("unauthorized"));
        return;
    }

    await next(context);
});

app.MapMethods("/health", ["GET", "HEAD"], () => Results.Ok(new HealthResponse("ok", ServiceName, version)));

app.Run();

internal sealed record HealthResponse(string Status, string Service, string Version);

internal sealed record ErrorResponse(string Error);

// Lets the integration tests start the app in memory.
public partial class Program;
