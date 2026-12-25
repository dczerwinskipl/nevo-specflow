import type { RuntimeFeature } from '../runtime-feature';
import { registerSessionErrorHandling } from '../sessions';
import { registerArtifactRoutes, type ArtifactRoutesOptions } from './http/routes';

/** The reads of artifacts through a Session; agents publish them through their Turn. */
export function createArtifactsFeature(options: ArtifactRoutesOptions): RuntimeFeature {
  return {
    // Every check uses the Session resource the Sessions feature registers.
    authorizationResources: [],
    register(app) {
      app.register((feature, _options, done) => {
        registerSessionErrorHandling(feature);
        registerArtifactRoutes(feature, options);
        done();
      });
    },
  };
}
