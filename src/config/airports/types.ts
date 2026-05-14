export type AirportCatalogueEntry = Readonly<{
  canonicalName: string;
  aliases: readonly string[];
  iata: readonly string[];
  default: string;
  country: string;
}>;
