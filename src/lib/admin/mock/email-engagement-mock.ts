/* MOCK: replace with real source */
/**
 * Opens, clicks and bounces of emails. Resend reports them by webhook, and no
 * webhook endpoint is connected yet, so these three are made up and shown with
 * the Sample data badge. Everything else on the Notifications screen is real.
 */
export const sampleEmailEngagement = () => ({ openRate: 0.46, clickRate: 0.12, bounceRate: 0.008, needs: "a Resend webhook endpoint" });
