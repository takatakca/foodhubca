import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
// @ts-expect-error js-yaml comes from ESLint without types, as in the relay Compose tests
import yaml from 'js-yaml';

it('limits standalone updates to the Food Hub service in this Compose project', () => {
  const { services: { foodhub, watchtower } } = yaml.load(readFileSync('deploy/compose.watchtower.yml', 'utf8'));
  const enable = 'com.centurylinklabs.watchtower.enable';
  const scope = 'com.centurylinklabs.watchtower.scope';
  expect(foodhub.image).toBe('ghcr.io/takatakca/foodhubca:latest');
  expect(foodhub.restart).toBe('unless-stopped');
  expect(foodhub.labels[enable]).toBe('true');
  expect(foodhub.labels[scope]).toBe('${COMPOSE_PROJECT_NAME}');
  expect(foodhub.volumes).toEqual(['media:/app/data/media']);
  expect(watchtower.image).toMatch(/@sha256:[a-f0-9]{64}$/);
  expect(watchtower.labels[enable]).toBe('false');
  expect(watchtower.restart).toBe('unless-stopped');
  expect(watchtower.environment).toMatchObject({
    WATCHTOWER_LABEL_ENABLE: 'true',
    WATCHTOWER_CLEANUP: 'true',
    WATCHTOWER_SCOPE: foodhub.labels[scope],
  });
  expect(watchtower.volumes).toEqual(['/var/run/docker.sock:/var/run/docker.sock']);
});

it('rebuilds the image after docs-only main pushes', () => {
  const workflow = readFileSync('.github/workflows/image.yml', 'utf8');
  expect(workflow).toMatch(/push:\s*\n\s*branches: \[main/);
  expect(workflow).not.toContain('paths-ignore:');
  expect(workflow).toContain('type=raw,value=latest,enable=${{ github.ref == \'refs/heads/main\' }}');
});
