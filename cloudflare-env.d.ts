declare namespace Cloudflare {
  interface Env {
    DB?: D1Database;
    /** Zero Trust team origin, e.g. https://myteam.cloudflareaccess.com */
    ACCESS_TEAM_DOMAIN?: string;
    /** Application Audience (AUD) tag of the Cloudflare Access application */
    ACCESS_AUD?: string;
  }
}
