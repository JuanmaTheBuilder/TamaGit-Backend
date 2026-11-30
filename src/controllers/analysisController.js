const prisma = require('../lib/prisma');
const {
  loadCommitDetails,
  scoreCommit,
  deltaFromScore,
  applyBranchRule,
  tierFromScore,
  coinRewardFromAnalysis,
  loadCommitDetail,
} = require('../lib/commitAnalysis');
const { commitChanges } = require('../lib/petStats');
const { createNotification } = require('./notificationController');
const { memberOf } = require('../lib/membership');
const groq = require('../lib/groq');

const DISHES_LIMIT = 30;

function noreplyLogin(email) {
  const match = /^(?:\d+\+)?([^@]+)@users\.noreply\.github\.com$/i.exec(email || '');
  return match ? match[1] : null;
}

/**
 * Who a commit pays its coins to: the email it was made with plus the Prisma
 * conditions to find that User. GitHub links the commit to its account (`author`)
 * even when that email is private on the profile, which is when User.email is null.
 */
function recipientQuery(commit) {
  const email = commit.commit?.author?.email || commit.commit?.committer?.email || null;
  const githubId = Number(commit.author?.id) || null;
  const login = commit.author?.login || noreplyLogin(email);
  return {
    email,
    or: [
      ...(githubId ? [{ githubId }] : []),
      ...(login ? [{ githubUsername: { equals: login, mode: 'insensitive' } }] : []),
      ...(email ? [{ email: { equals: email, mode: 'insensitive' } }] : []),
    ],
  };
}

async function rewardRecipient(commit) {
  const { email, or } = recipientQuery(commit);
  if (!or.length) return { email: null, user: null };
  const user = await prisma.user.findFirst({ where: { OR: or } });
  return { email, user };
}

async function projectAccess(projectId, user) {
  const project = await prisma.project.findUnique({ where: { id: projectId } });
  if (!project) return { error: { status: 404, error: 'Proyecto no encontrado' } };

  if (project.ownerId === user.id || user.isAdmin) return { project };

  const member = await memberOf(project.id, user.id);
  if (!member) return { error: { status: 403, error: 'No tienes permiso para este proyecto' } };

  return { project };
}

async function branchCommits(token, fullName, branch, since) {
  try {
    const chunk = await loadCommitDetails(token, fullName, branch);
    return (chunk || [])
      .filter((c) => {
        const d = c.commit?.author?.date ? new Date(c.commit.author.date) : null;
        return d && d >= since;
      })
      .map((c) => ({ commit: c, branch }));
  } catch {
    return [];
  }
}

const analyze = async (req, res) => {
  const projectId = Number(req.params.projectId);

  try {
    const { project, error } = await projectAccess(projectId, req.user);
    if (error) return res.status(error.status).json({ error: error.error });

    if (!req.user.githubAccessToken) {
      return res.status(401).json({ error: 'Este usuario no tiene token de GitHub vigente. Vuelve a iniciar sesión.' });
    }

    const pet = await prisma.pet.findUnique({ where: { projectId: project.id } });
    if (!pet) return res.status(400).json({ error: 'Este proyecto no tiene mascota aún' });

    const since = pet.createdAt;
    const branches = [...new Set([pet.lifeBranch, project.defaultBranch].filter(Boolean))];

    const fetched = [];
    for (const branch of branches) {
      const commits = await branchCommits(req.user.githubAccessToken, project.fullName, branch, since);
      fetched.push(...commits);
    }

    const seen = new Set();
    const unique = [];
    for (const item of fetched) {
      if (!seen.has(item.commit.sha)) {
        seen.add(item.commit.sha);
        unique.push(item);
      }
    }

    const result = [];
    let petAfter = pet;
    let applied = 0;
    let coinsAwardedTotal = 0;
    let coinsAwardedToMe = 0;

    for (const { commit, branch } of unique) {
      const existing = await prisma.commitAnalysis.findUnique({
        where: { projectId_sha: { projectId: project.id, sha: commit.sha } },
      });
      if (existing) {
        result.push({ sha: commit.sha, status: 'existe' });
        continue;
      }

      let enriched = commit;
      try {
        const detail = await loadCommitDetail(
          req.user.githubAccessToken,
          project.fullName,
          commit.sha
        );
        if (detail) {
          enriched = {
            ...commit,
            commit: detail.commit || commit.commit,
            files: detail.files || [],
            stats: detail.stats || { additions: 0, deletions: 0 },
          };
        }
      } catch {
        enriched = commit;
      }

      const analysis = scoreCommit(enriched);
      const date = enriched.commit?.author?.date ? new Date(enriched.commit.author.date) : null;
      const reward = coinRewardFromAnalysis(analysis);
      const recipient = reward > 0 ? await rewardRecipient(enriched) : { email: null, user: null };
      const coinsAwarded = reward > 0 && recipient.user ? reward : 0;

      await prisma.$transaction(async (tx) => {
        await tx.commitAnalysis.create({
          data: {
            projectId: project.id,
            sha: commit.sha,
            message: enriched.commit?.message?.split('\n')[0] || '(sin mensaje)',
            author: enriched.commit?.author?.name || enriched.commit?.committer?.name || null,
            date,
            commitUrl: commit.html_url || null,
            branch,
            score: analysis.score,
            additions: analysis.additions,
            deletions: analysis.deletions,
            coinsAwarded,
            coinsRecipientEmail: coinsAwarded > 0 ? recipient.email : null,
            findings: analysis.findings,
            summary: null,
          },
        });
        if (coinsAwarded > 0) {
          await tx.user.update({
            where: { id: recipient.user.id },
            data: { coins: { increment: coinsAwarded } },
          });
        }
      });

      if (coinsAwarded > 0) {
        const commitMessage =
          enriched.commit?.message?.split('\n')[0] || commit.sha.slice(0, 7);
        await createNotification(req.app.locals, {
          userId: recipient.user.id,
          type: 'coins_reward',
          message: `+${coinsAwarded} monedas por "${commitMessage}"`,
          projectId: project.id,
        });
      }

      const isLifeBranch = branch === pet.lifeBranch;
      const delta = applyBranchRule(deltaFromScore(analysis), isLifeBranch);
      petAfter = { ...petAfter, ...commitChanges(petAfter, delta) };
      applied += 1;
      coinsAwardedTotal += coinsAwarded;
      if (recipient.user?.id === req.user.id) coinsAwardedToMe += coinsAwarded;

      result.push({
        sha: commit.sha,
        status: 'nuevo',
        coinsAwarded,
        recipientEmail: coinsAwarded > 0 ? recipient.email : null,
      });
    }

    if (applied > 0) {
      await prisma.pet.update({
        where: { id: pet.id },
        data: {
          health: petAfter.health,
          hunger: petAfter.hunger,
          happiness: Math.max(0, Math.min(100, petAfter.happiness)),
        },
      });
    }

    // Análisis cualitativo del último commit (el del bocadillo), cacheado por sha.
    // Bocadillo IA del último commit, cacheado por sha: solo se genera si aún no
    // existe summary, para no gastar tokens en cada sync. No toca stats.
    let latest = null;
    try {
      const row = await prisma.commitAnalysis.findFirst({
        where: { projectId: project.id },
        orderBy: { date: 'desc' },
      });
      if (row) {
        let summary = row.summary;
        if (!summary) {
          try {
            summary = await groq.petMessage({
              commit: { message: row.message, branch: row.branch },
              score: row.score,
              findings: (Array.isArray(row.findings) ? row.findings : []).map((f) => String(f)),
            });
            if (summary) {
              await prisma.commitAnalysis.update({ where: { id: row.id }, data: { summary } });
            }
          } catch {
            // sin IA o fallo de red: se deja null
          }
        }
        latest = {
          sha: row.sha,
          branch: row.branch ?? '',
          score: row.score,
          message: row.message,
          date: row.date,
          summary,
        };
      }
    } catch {
      // sin análisis aún
    }

    const me = await prisma.user.findUnique({
      where: { id: req.user.id },
      select: { coins: true },
    });

    res.json({
      analyzed: unique.length,
      newCommits: result.filter((r) => r.status === 'nuevo').length,
      applied,
      coinsAwarded: coinsAwardedTotal,
      coinsAwardedToMe,
      coins: me?.coins ?? null,
      latest,
    });
  } catch (err) {
    res.status(500).json({ error: 'No se pudo analizar el proyecto', details: err.message });
  }
};

const listAnalyses = async (req, res) => {
  const projectId = Number(req.params.projectId);
  try {
    const { project, error } = await projectAccess(projectId, req.user);
    if (error) return res.status(error.status).json({ error: error.error });

    const analyses = await prisma.commitAnalysis.findMany({
      where: { projectId: project.id },
      orderBy: { date: 'desc' },
      take: DISHES_LIMIT,
    });

    res.json(
      analyses.map((a) => ({
        id: a.id,
        sha: a.sha,
        message: a.message,
        author: a.author,
        date: a.date,
        commitUrl: a.commitUrl,
        branch: a.branch,
        score: a.score,
        additions: a.additions,
        deletions: a.deletions,
        coinsAwarded: a.coinsAwarded,
        coinsRecipientEmail: a.coinsRecipientEmail,
        findings: a.findings,
        summary: a.summary,
        fedAt: a.fedAt,
      }))
    );
  } catch (err) {
    res.status(500).json({ error: 'No se pudieron cargar los análisis', details: err.message });
  }
};

const dishes = async (req, res) => {
  const projectId = Number(req.params.projectId);

  try {
    const { project, error } = await projectAccess(projectId, req.user);
    if (error) return res.status(error.status).json({ error: error.error });

    const rows = await prisma.commitAnalysis.findMany({
      where: { projectId: project.id },
      orderBy: { date: 'desc' },
      take: DISHES_LIMIT,
    });

    const foods = await prisma.food.findMany();
    const foodByTier = { small: null, medium: null, large: null };
    for (const tier of ['small', 'medium', 'large']) {
      foodByTier[tier] = foods.find((f) => f.size === tier) ?? foods[0] ?? null;
    }

    res.json(
      rows.map((a) => {
        const tier = tierFromScore(a.score);
        return {
          commitId: a.id,
          sha: a.sha,
          message: a.message,
          summary: a.summary,
          date: a.date,
          branch: a.branch,
          score: a.score,
          additions: a.additions,
          coinsAwarded: a.coinsAwarded,
          tier,
          fed: Boolean(a.fedAt),
          food: foodByTier[tier],
        };
      })
    );
  } catch (err) {
    res.status(500).json({ error: 'No se pudieron cargar los platillos', details: err.message });
  }
};

module.exports = { analyze, listAnalyses, dishes, DISHES_LIMIT, recipientQuery };