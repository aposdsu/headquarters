export default {
  fetch: () => new Response(null, { status: 410 }),
} satisfies ExportedHandler;
