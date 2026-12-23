import type { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";
import { eq, and, desc } from "drizzle-orm";
import { db } from "../db/index.js";
import { contracts, analyses } from "../db/schema.js";
import { requireAuth } from "../middleware/auth.js";
import { sendErrorResponse } from "../utils/errors.js";
import { sendAnalysisCompleteEmail } from "../utils/email.js";
import { runPolicyAnalysis } from "../utils/ai-analysis.js";
import { ErrorCode } from "../types/index.js";

/**
 * POST /api/analyses
 * Generate an analysis for a policy using OpenAI
 */
async function createAnalysis(request: FastifyRequest, reply: FastifyReply) {
  try {
    // Require authentication
    await requireAuth(request, reply);
    const user = request.user;
    if (!user) {
      request.log.warn("Authentication failed or user not found");
      return;
    }

    const body = request.body as { policyId: string };
    const { policyId } = body;

    if (!policyId) {
      return sendErrorResponse(reply, 400, ErrorCode.VALIDATION_ERROR, "policyId is required");
    }

    // Get the policy/contract from database
    const [contract] = await db
      .select()
      .from(contracts)
      .where(and(eq(contracts.id, policyId), eq(contracts.userId, user.id), eq(contracts.isDeleted, false)))
      .limit(1);

    if (!contract) {
      return sendErrorResponse(reply, 404, ErrorCode.NOT_FOUND, "Policy not found");
    }

    // Check if analysis already exists
    const [existingAnalysis] = await db.select().from(analyses).where(eq(analyses.contractId, policyId)).limit(1);

    if (existingAnalysis) {
      return sendErrorResponse(reply, 400, ErrorCode.VALIDATION_ERROR, "Analysis already exists for this policy");
    }

    // Update contract status to processing
    await db.update(contracts).set({ status: "processing", updatedAt: new Date() }).where(eq(contracts.id, policyId));

    try {
      request.log.info("Running AI analysis");
      const result = await runPolicyAnalysis(contract);
      const analysisResult = result.text;
      const tokensUsed = result.tokensUsed;
      request.log.info(`OpenAI analysis complete, tokens used: ${tokensUsed}`);

      // Store analysis in database
      // Store the full markdown in analysisResult
      request.log.info("Storing analysis in database");
      const [newAnalysis] = await db
        .insert(analyses)
        .values({
          contractId: policyId,
          aiModel: result.model,
          aiTokensUsed: tokensUsed,
          analysisResult: analysisResult, // Full markdown report stored here
        })
        .returning();

      // Update contract status to analyzed
      await db
        .update(contracts)
        .set({
          status: "analyzed",
          processedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(contracts.id, policyId));

      request.log.info(`Analysis stored successfully with id: ${newAnalysis.id}`);

      // Send email notification (non-blocking - don't fail if email fails)
      sendAnalysisCompleteEmail(
        user.email,
        user.name,
        contract.originalFileName,
        newAnalysis.id,
        policyId,
        request.log
      ).catch((error) => {
        // Log error but don't throw - analysis was successful
        request.log.error(error, "Failed to send analysis complete email (non-critical)");
      });

      return reply.status(201).send({
        success: true,
        analysis: {
          id: newAnalysis.id,
          contractId: newAnalysis.contractId,
          aiModel: newAnalysis.aiModel,
          aiTokensUsed: newAnalysis.aiTokensUsed,
          createdAt: newAnalysis.createdAt.toISOString(),
        },
      });
    } catch (error) {
      request.log.error(error, "Error during analysis generation");

      // Update contract status to failed
      await db
        .update(contracts)
        .set({
          status: "failed",
          updatedAt: new Date(),
        })
        .where(eq(contracts.id, policyId));

      if (error instanceof Error) {
        return sendErrorResponse(reply, 500, ErrorCode.INTERNAL_ERROR, `Analysis failed: ${error.message}`);
      }
      return sendErrorResponse(reply, 500, ErrorCode.INTERNAL_ERROR, "Failed to generate analysis");
    }
  } catch (error) {
    request.log.error(error, "Error creating analysis");
    return sendErrorResponse(reply, 500, ErrorCode.INTERNAL_ERROR, "Failed to create analysis");
  }
}

/**
 * GET /api/analyses
 * Get all analyses for the authenticated user
 */
async function getAnalyses(request: FastifyRequest, reply: FastifyReply) {
  try {
    // Require authentication
    await requireAuth(request, reply);
    const user = request.user;
    if (!user) {
      request.log.warn("Authentication failed or user not found");
      return;
    }

    // Get analyses with contract information
    const analysesList = await db
      .select({
        id: analyses.id,
        contractId: analyses.contractId,
        aiModel: analyses.aiModel,
        aiTokensUsed: analyses.aiTokensUsed,
        analysisResult: analyses.analysisResult,
        createdAt: analyses.createdAt,
        updatedAt: analyses.updatedAt,
        contract: {
          id: contracts.id,
          originalFileName: contracts.originalFileName,
          coverageStart: contracts.coverageStart,
          coverageEnd: contracts.coverageEnd,
          status: contracts.status,
        },
      })
      .from(analyses)
      .innerJoin(contracts, eq(analyses.contractId, contracts.id))
      .where(and(eq(contracts.userId, user.id), eq(contracts.isDeleted, false)))
      .orderBy(desc(analyses.createdAt));

    // Format response
    const formattedAnalyses = analysesList.map((analysis) => ({
      id: analysis.id,
      contractId: analysis.contractId,
      aiModel: analysis.aiModel,
      aiTokensUsed: analysis.aiTokensUsed,
      analysisResult: analysis.analysisResult,
      createdAt: analysis.createdAt.toISOString(),
      updatedAt: analysis.updatedAt.toISOString(),
      policy: {
        id: analysis.contract.id,
        originalFileName: analysis.contract.originalFileName,
        coverageStart: analysis.contract.coverageStart,
        coverageEnd: analysis.contract.coverageEnd || undefined,
        status: analysis.contract.status,
      },
    }));

    return reply.status(200).send({
      analyses: formattedAnalyses,
      total: formattedAnalyses.length,
    });
  } catch (error) {
    request.log.error(error, "Error fetching analyses");
    return sendErrorResponse(reply, 500, ErrorCode.INTERNAL_ERROR, "Failed to fetch analyses");
  }
}

/**
 * GET /api/analyses/:id
 * Get a single analysis by ID
 */
async function getAnalysis(request: FastifyRequest, reply: FastifyReply) {
  try {
    // Require authentication
    await requireAuth(request, reply);
    const user = request.user;
    if (!user) {
      request.log.warn("Authentication failed or user not found");
      return;
    }

    const { id } = request.params as { id: string };

    if (!id) {
      return sendErrorResponse(reply, 400, ErrorCode.VALIDATION_ERROR, "Analysis ID is required");
    }

    // Get analysis with contract information
    const [analysisData] = await db
      .select({
        id: analyses.id,
        contractId: analyses.contractId,
        aiModel: analyses.aiModel,
        aiTokensUsed: analyses.aiTokensUsed,
        analysisResult: analyses.analysisResult,
        createdAt: analyses.createdAt,
        updatedAt: analyses.updatedAt,
        contract: {
          id: contracts.id,
          originalFileName: contracts.originalFileName,
          coverageStart: contracts.coverageStart,
          coverageEnd: contracts.coverageEnd,
          status: contracts.status,
        },
      })
      .from(analyses)
      .innerJoin(contracts, eq(analyses.contractId, contracts.id))
      .where(and(eq(analyses.id, id), eq(contracts.userId, user.id), eq(contracts.isDeleted, false)))
      .limit(1);

    if (!analysisData) {
      return sendErrorResponse(reply, 404, ErrorCode.NOT_FOUND, "Analysis not found");
    }

    // Format response
    return reply.status(200).send({
      id: analysisData.id,
      contractId: analysisData.contractId,
      aiModel: analysisData.aiModel,
      aiTokensUsed: analysisData.aiTokensUsed,
      analysisResult: analysisData.analysisResult,
      createdAt: analysisData.createdAt.toISOString(),
      updatedAt: analysisData.updatedAt.toISOString(),
      policy: {
        id: analysisData.contract.id,
        originalFileName: analysisData.contract.originalFileName,
        coverageStart: analysisData.contract.coverageStart,
        coverageEnd: analysisData.contract.coverageEnd || undefined,
        status: analysisData.contract.status,
      },
    });
  } catch (error) {
    request.log.error(error, "Error fetching analysis");
    return sendErrorResponse(reply, 500, ErrorCode.INTERNAL_ERROR, "Failed to fetch analysis");
  }
}

/**
 * Register analysis routes
 */
export async function analysesRoutes(fastify: FastifyInstance) {
  fastify.post("/api/analyses", createAnalysis);
  fastify.get("/api/analyses", getAnalyses);
  fastify.get("/api/analyses/:id", getAnalysis);
}
