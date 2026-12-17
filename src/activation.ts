import {
  createRuntimeEndpointAdapterFacet,
  runtimeConfigActionLimits,
  runtimeConfigCredentialRef,
  runtimeConfigExact,
  runtimeConfigObject,
  runtimeConfigPositiveInteger,
  runtimeConfigString,
} from "@hypit/runtime-local/extension";

import { createAdmissionPackageFacet } from "@hypit/hypit/admission";
import { createMarkupSurfaceFacet } from "@hypit/hypit/markup";
import { createProducerPackageFacet } from "@hypit/hypit/producer";

import { haryAiComponent, haryAiDefinition, haryAiManifest, haryAiMarkupSurfaces, haryAiModuleRef } from "./models.js";
import { createHaryAiProvider, haryAiProviderModuleRef } from "./provider.js";

const adapter = createRuntimeEndpointAdapterFacet({
  use: haryAiProviderModuleRef.name,
  activate(context) {
    if (context.pool === undefined) throw new Error("HaryAI Provider Pool is required");
    const config = runtimeConfigObject(context.config, "HaryAI");
    runtimeConfigExact(config, [
      "baseUrl", "apiKey", "unlock", "defaultConcurrency", "actionLimits",
      "pollIntervalMs", "requestTimeoutMs", "operationTimeoutMs",
    ], "HaryAI");
    const baseUrl = runtimeConfigString(config.baseUrl, "HaryAI baseUrl");
    if (baseUrl !== undefined) {
      const url = new URL(baseUrl);
      if (url.protocol !== "https:" && url.hostname !== "localhost" && url.hostname !== "127.0.0.1") {
        throw new Error("HaryAI baseUrl must use HTTPS or loopback");
      }
    }
    if (config.unlock !== undefined && typeof config.unlock !== "boolean") throw new Error("HaryAI unlock must be true or false");
    const apiKey = runtimeConfigCredentialRef(config.apiKey, "HaryAI apiKey");
    if (apiKey === undefined) throw new Error("HaryAI apiKey CredentialRef is required");
    const actionLimits = runtimeConfigActionLimits(config.actionLimits);
    const defaultConcurrency = runtimeConfigPositiveInteger(config.defaultConcurrency, "HaryAI defaultConcurrency");
    const pollIntervalMs = runtimeConfigPositiveInteger(config.pollIntervalMs, "HaryAI pollIntervalMs");
    const requestTimeoutMs = runtimeConfigPositiveInteger(config.requestTimeoutMs, "HaryAI requestTimeoutMs");
    const operationTimeoutMs = runtimeConfigPositiveInteger(config.operationTimeoutMs, "HaryAI operationTimeoutMs");
    return {
      endpoint: createHaryAiProvider({
        instance: context.instance,
        pool: context.pool,
        apiKey,
        ...(baseUrl === undefined ? {} : { baseUrl }),
        ...(config.unlock === true ? { unlock: true } : {}),
        ...(defaultConcurrency === undefined ? {} : { defaultConcurrency }),
        ...(actionLimits === undefined ? {} : { actionLimits }),
        ...(pollIntervalMs === undefined ? {} : { pollIntervalMs }),
        ...(requestTimeoutMs === undefined ? {} : { requestTimeoutMs }),
        ...(operationTimeoutMs === undefined ? {} : { operationTimeoutMs }),
      }),
    };
  },
});

/**
 * One package, two parts: the Provider (named by a Runtime Profile's `use`)
 * and the Model module for HaryAI's models no Hypit package defines
 * (`<import as="haryai" from="hypit-provider-haryai@1"/>`).
 */
export const hypitPackage = {
  format: "hypit.package@1" as const,
  modules: [{ manifest: haryAiManifest }],
  facets: [
    adapter,
    createProducerPackageFacet(haryAiComponent),
    createAdmissionPackageFacet(haryAiComponent),
    haryAiDefinition.facet,
    ...haryAiMarkupSurfaces.map((surface) => createMarkupSurfaceFacet({ module: haryAiModuleRef, declaration: surface.declaration, handler: surface.handler })),
  ],
};
export default hypitPackage;
