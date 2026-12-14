import { createPreviewContext } from './server.js';

async function main() {
  const [, , command = 'overview', arg1, arg2] = process.argv;
  const ctx = createPreviewContext();
  await ctx.service.syncWorkspace();

  switch (command) {
    case 'overview': {
      const overview = await ctx.service.listOverview();
      console.log(JSON.stringify(overview, null, 2));
      break;
    }
    case 'analyze': {
      const issueKey = arg1 || 'PLAT-104';
      const report = await ctx.service.analyzeIssue(issueKey);
      console.log(JSON.stringify(report, null, 2));
      break;
    }
    case 'drift': {
      const issueKey = arg1 || 'PLAT-104';
      const report = await ctx.service.detectSpecDrift({ issueKey, pageId: arg2 || null });
      console.log(JSON.stringify(report, null, 2));
      break;
    }
    case 'blast': {
      const issueKey = arg1 || 'PLAT-104';
      const report = await ctx.service.scoreBlastRadius({ issueKey });
      console.log(JSON.stringify(report, null, 2));
      break;
    }
    case 'patch': {
      const issueKey = arg1 || 'PLAT-104';
      const pageId = arg2 || 'conf-1001';
      const report = await ctx.service.proposeDocPatch({ issueKey, pageId });
      console.log(JSON.stringify(report, null, 2));
      break;
    }
    default: {
      console.error('Usage: node src/local/cli.js [overview|analyze|drift|blast|patch] [issueKey] [pageId]');
      process.exitCode = 1;
    }
  }
}

main();
