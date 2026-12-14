import { headers } from "next/headers";
import { redirect } from "next/navigation";
import AuthForm from "@/components/auth-form";
import { auth } from "@/lib/auth";
import { safeInvitationReturnTo } from "@/lib/auth-return-to";
import { getProfileForUser } from "@/lib/profile-service";
import { hasProductPermission } from "@/lib/product-authorization";
import { availableSocialProviders } from "@/lib/available-social-providers";
import {
  productAuthDestination,
  signedInProductDestination,
  type AuthMode,
  type ProductExperience,
} from "@/lib/product-entry";

export default async function ProductAuthPage({
  product,
  mode,
  returnTo: candidateReturnTo,
  authError,
}: {
  product: ProductExperience;
  mode: AuthMode;
  returnTo?: string;
  /** Better Auth's `?error=` code from a failed verification link or social sign-in. */
  authError?: string;
}) {
  const returnTo = safeInvitationReturnTo(candidateReturnTo);
  const session = await auth.api.getSession({ headers: await headers() });

  if (session) {
    if (returnTo) redirect(returnTo);
    if (product === "work") {
      if (!(await hasProductPermission(session.user.id, "WORK_OS_ACCESS"))) redirect("/products?access=denied");
      redirect(signedInProductDestination("work"));
    }
    const profile = await getProfileForUser(session.user.id);
    redirect(signedInProductDestination("lifestyle", Boolean(profile?.onboardingCompleted)));
  }

  return <AuthForm
    mode={mode}
    product={product}
    returnTo={returnTo}
    defaultDestination={productAuthDestination(product, mode)}
    authError={authError}
    socialProviders={await availableSocialProviders()}
  />;
}
