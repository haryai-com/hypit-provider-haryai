import type {
  AsyncEndpoint,
  EndpointInstance,
  EndpointRegistrar,
  EndpointStartContext,
  ImmediateEndpointHandler,
  ResourceStore,
} from "@hypit/hypit/endpoint";
import type { BlobRef, CanonicalValue, CapabilityRef, ResourceId, TypeRef } from "@hypit/hypit/protocol";

/** An in-memory ResourceStore, enough for a Provider to read references and store results. */
export class Resources implements ResourceStore {
  readonly values = new Map<string, Uint8Array>();
  #next = 0;
  async put(bytes: Uint8Array, mediaType: string): Promise<BlobRef> {
    const resource = `res_${++this.#next}` as ResourceId;
    this.values.set(resource, Uint8Array.from(bytes));
    return { kind: "blob", resource, size: bytes.byteLength, mediaType };
  }
  async write(resource: BlobRef, bytes: Uint8Array): Promise<void> { this.values.set(resource.resource, Uint8Array.from(bytes)); }
  async get(resource: ResourceId): Promise<Uint8Array | undefined> { return this.values.get(resource); }
  async has(resource: ResourceId): Promise<boolean> { return this.values.has(resource); }
}

type Registered =
  | { readonly kind: "immediate"; readonly handler: ImmediateEndpointHandler }
  | { readonly kind: "asynchronous"; readonly endpoint: AsyncEndpoint };

const key = (capability: CapabilityRef) => `${capability.module.name}@${capability.module.version}#${capability.name}`;

/** Install an Endpoint the way a Host does and hand back what it registered per capability. */
export async function install(provider: EndpointInstance): Promise<(capability: CapabilityRef) => Registered> {
  const registered = new Map<string, Registered>();
  const registrar: EndpointRegistrar = {
    registerImmediateEndpoint(_id: string, capability: CapabilityRef, _returns: TypeRef, handler: ImmediateEndpointHandler) {
      registered.set(key(capability), { kind: "immediate", handler });
    },
    registerAsyncEndpoint(_id: string, capability: CapabilityRef, _returns: TypeRef, endpoint: AsyncEndpoint) {
      registered.set(key(capability), { kind: "asynchronous", endpoint });
    },
  };
  await provider.install(registrar);
  return (capability) => {
    const found = registered.get(key(capability));
    if (found === undefined) throw new Error(`nothing registered for ${key(capability)}`);
    return found;
  };
}

export function context(capability: CapabilityRef, returns: TypeRef, constraints: CanonicalValue, resources: ResourceStore,
  checkpoints: unknown[] = []): EndpointStartContext {
  const need = { id: "need:test", capability, returns, constraints, result: "record:test" } as const;
  return {
    need, command: { kind: "fulfill-need", id: "command:test", need } as EndpointStartContext["command"],
    operation: "operation:test", resources, credentials: { apiKey: { secret: "test-key" } },
    checkpoint: async (value) => { checkpoints.push(value); },
  } as EndpointStartContext;
}
