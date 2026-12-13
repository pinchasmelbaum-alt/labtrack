# Build context: repository root (see docker-compose.yml).
FROM mcr.microsoft.com/dotnet/sdk:10.0-alpine AS build
WORKDIR /src
COPY services/extraction/src/LabTrack.Extraction.csproj ./
RUN dotnet restore
COPY services/extraction/src/ ./
RUN dotnet publish -c Release -o /out --no-restore

FROM mcr.microsoft.com/dotnet/aspnet:10.0-alpine
WORKDIR /app
ENV ASPNETCORE_HTTP_PORTS=8080
COPY --from=build /out ./
# Non-root user that ships with the official .NET images.
USER $APP_UID
EXPOSE 8080
ENTRYPOINT ["dotnet", "LabTrack.Extraction.dll"]
