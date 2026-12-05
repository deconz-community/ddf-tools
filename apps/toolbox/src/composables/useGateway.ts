import type {
  EndpointDefinition,
  EndpointParams,
  EndpointResult,
} from "@deconz-community/api-client/gateway";
import type { MaybeRef } from "vue";
import { gatewayRequest } from "~/machines/gateway";

type RequestParams<E extends EndpointDefinition> =
  {} extends EndpointParams<E> ? [params?: EndpointParams<E>] : [params: EndpointParams<E>];

export function useGateway(gatewayId: MaybeRef<string | undefined>) {
  const machines = createUseAppMachine();
  const gatewayIdRef = computed(() => ({ id: toValue(gatewayId) ?? "" }));

  const gatewayMachine = machines.use("gateway", gatewayIdRef);

  /**
   * Calls an endpoint of `@deconz-community/api-client/gateway` through the
   * gateway machine. Rejects with the client's `ApiError`, or with an `Error`
   * when the gateway is offline.
   */
  function request<E extends EndpointDefinition>(
    endpoint: E,
    ...[params]: RequestParams<E>
  ): Promise<EndpointResult<E>> {
    return new Promise<EndpointResult<E>>((resolve, reject) => {
      const event = gatewayRequest(endpoint, params, resolve, reject);
      if (!gatewayMachine.state?.can(event)) {
        reject(new Error("The gateway is offline."));
        return;
      }
      gatewayMachine.send(event);
    });
  }

  return reactive({
    request,
    send: gatewayMachine.send,
    select: gatewayMachine.select,
    state: gatewayMachine.select((state) => state),
    credentials: gatewayMachine.select((state) => state.context.credentials),
    config: gatewayMachine.select((state) => state.context.config),
    devices: gatewayMachine.select((state) => state.context.devices),
    bundles: gatewayMachine.select((state) => state.context.bundles),
  });
}
