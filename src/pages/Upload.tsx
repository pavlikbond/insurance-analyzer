import { useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import { useAddDocument, usePricing, useReviewCheckout, useSaveCase } from "@/hooks/useCases";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { DatePicker } from "@/components/ui/date-picker";
import { Disclaimer } from "@/components/Disclaimer";
import { Upload as UploadIcon, FileText, X, ShieldCheck } from "lucide-react";
import { formatPrice } from "@/lib/format";
import { POLICY_TYPES, type IntakeAnswers } from "@/types/review";
import { toast } from "sonner";

const MAX_FILE_BYTES = 10 * 1024 * 1024;

const requestSchema = z.object({
  file: z.instanceof(File, { message: "Please select your policy PDF" }),
  coverageStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Please choose the date your coverage started"),
  policyType: z.enum(POLICY_TYPES.map((t) => t.value) as [string, ...string[]], { message: "Please choose a policy type" }),
  state: z.string().trim().min(2, "Please enter the state the property or vehicle is in"),
  carrier: z.string().optional(),
  propertyDetails: z.string().optional(),
  claimsHistory: z.string().optional(),
  concerns: z.string().optional(),
  contactPhone: z
    .string()
    .trim()
    .refine((v) => v.replace(/\D/g, "").length >= 7, "Please enter a phone number we can reach you on"),
  contactConsent: z.boolean().refine((v) => v === true, "Please confirm you're okay with us contacting you"),
});

type RequestForm = z.infer<typeof requestSchema>;

export function Upload() {
  const saveCase = useSaveCase();
  const addDocument = useAddDocument();
  const checkout = useReviewCheckout();
  const { data: pricing } = usePricing();
  const [dragActive, setDragActive] = useState(false);
  const [isRedirecting, setIsRedirecting] = useState(false);
  // What an earlier attempt already did, so that trying again doesn't make a second case or upload the same file twice.
  const progressRef = useRef<{ caseId?: string; uploaded?: File }>({});

  const form = useForm<RequestForm>({
    resolver: zodResolver(requestSchema),
    defaultValues: {
      coverageStart: new Date().toISOString().split("T")[0],
      carrier: "",
      propertyDetails: "",
      claimsHistory: "",
      concerns: "",
      contactPhone: "",
      contactConsent: false,
      state: "",
    },
  });

  const fileValue = form.watch("file");
  const isBusy = saveCase.isPending || addDocument.isPending || checkout.isPending || isRedirecting;

  const acceptFile = (file: File) => {
    if (file.type !== "application/pdf") {
      toast.error("Please upload a PDF file");
    } else if (file.size > MAX_FILE_BYTES) {
      toast.error("File size must be less than 10MB");
    } else {
      form.setValue("file", file, { shouldValidate: true });
    }
  };

  const onSubmit = async (data: RequestForm) => {
    try {
      const progress = progressRef.current;
      // A different file needs a new case: the old one already holds the other file.
      if (progress.uploaded && progress.uploaded !== data.file) progressRef.current = {};
      const { id: caseId } = await saveCase.mutateAsync({
        id: progressRef.current.caseId,
        coverageStart: data.coverageStart,
        intake: {
          policyType: data.policyType as IntakeAnswers["policyType"],
          state: data.state,
          carrier: data.carrier,
          propertyDetails: data.propertyDetails,
          claimsHistory: data.claimsHistory,
          concerns: data.concerns,
        },
        contactPhone: data.contactPhone,
        contactConsent: true,
      });
      progressRef.current.caseId = caseId;
      if (!progressRef.current.uploaded) {
        await addDocument.mutateAsync({ caseId, file: data.file });
        progressRef.current.uploaded = data.file;
      }
      const { checkoutUrl } = await checkout.mutateAsync(caseId);

      // Hand off to Stripe's hosted checkout.
      setIsRedirecting(true);
      window.location.href = checkoutUrl;
    } catch (error) {
      setIsRedirecting(false);
      toast.error(error instanceof Error ? error.message : "Something went wrong. Please try again.");
    }
  };

  return (
    <div className="space-y-6 max-w-3xl">
      <div>
        <h1 className="text-3xl font-bold">Request a policy review</h1>
        <p className="text-muted-foreground mt-2">
          A real insurance professional will read your policy and send you a written review
          {pricing ? ` within 3–5 business days` : ""}. The more you tell us, the more useful the review.
        </p>
      </div>

      <Form {...form}>
        <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>1. Your policy</CardTitle>
              <CardDescription>Upload the full policy PDF, including the declarations page and endorsements.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              <FormField
                control={form.control}
                name="file"
                render={() => (
                  <FormItem>
                    <FormLabel>Policy PDF</FormLabel>
                    <FormControl>
                      <div
                        className={`border-2 border-dashed rounded-lg p-8 text-center transition-colors ${
                          dragActive ? "border-primary bg-primary/5" : "border-input"
                        }`}
                        onDragEnter={(e) => {
                          e.preventDefault();
                          setDragActive(true);
                        }}
                        onDragOver={(e) => {
                          e.preventDefault();
                          setDragActive(true);
                        }}
                        onDragLeave={(e) => {
                          e.preventDefault();
                          setDragActive(false);
                        }}
                        onDrop={(e) => {
                          e.preventDefault();
                          setDragActive(false);
                          if (e.dataTransfer.files?.[0]) acceptFile(e.dataTransfer.files[0]);
                        }}
                      >
                        {fileValue ? (
                          <div className="space-y-2">
                            <FileText className="mx-auto h-12 w-12 text-primary" />
                            <p className="font-medium">{fileValue.name}</p>
                            <p className="text-sm text-muted-foreground">{(fileValue.size / 1024 / 1024).toFixed(2)} MB</p>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() => {
                                form.setValue("file", undefined as unknown as File);
                                form.resetField("file");
                              }}
                            >
                              <X className="mr-2 h-4 w-4" />
                              Remove
                            </Button>
                          </div>
                        ) : (
                          <div className="space-y-2">
                            <UploadIcon className="mx-auto h-12 w-12 text-muted-foreground" />
                            <div>
                              <label htmlFor="file-upload" className="cursor-pointer text-primary hover:underline">
                                Click to upload
                              </label>
                              <span className="text-muted-foreground"> or drag and drop</span>
                            </div>
                            <p className="text-sm text-muted-foreground">PDF files only, max 10MB</p>
                            <input
                              id="file-upload"
                              type="file"
                              accept=".pdf"
                              className="hidden"
                              onChange={(e) => {
                                if (e.target.files?.[0]) acceptFile(e.target.files[0]);
                              }}
                            />
                          </div>
                        )}
                      </div>
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="coverageStart"
                render={({ field }) => {
                  const maxDate = new Date();
                  maxDate.setFullYear(maxDate.getFullYear() + 1);
                  return (
                    <FormItem>
                      <FormLabel>Coverage start date</FormLabel>
                      <FormControl>
                        <DatePicker
                          value={field.value}
                          onChange={field.onChange}
                          placeholder="Select start date"
                          maxDate={maxDate}
                        />
                      </FormControl>
                      <FormDescription>The date this policy term began (it's on your declarations page).</FormDescription>
                      <FormMessage />
                    </FormItem>
                  );
                }}
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>2. About your situation</CardTitle>
              <CardDescription>This is what lets the reviewer go beyond the PDF. Short answers are fine.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="grid gap-6 sm:grid-cols-2">
                <FormField
                  control={form.control}
                  name="policyType"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Type of policy</FormLabel>
                      <Select onValueChange={field.onChange} value={field.value}>
                        <FormControl>
                          <SelectTrigger className="w-full">
                            <SelectValue placeholder="Choose one" />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          {POLICY_TYPES.map((t) => (
                            <SelectItem key={t.value} value={t.value}>
                              {t.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="state"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>State</FormLabel>
                      <FormControl>
                        <Input {...field} placeholder="e.g. Texas" />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

              <FormField
                control={form.control}
                name="carrier"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Insurance company (optional)</FormLabel>
                    <FormControl>
                      <Input {...field} placeholder="e.g. State Farm" />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="propertyDetails"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Property or vehicle details (optional)</FormLabel>
                    <FormControl>
                      <Textarea
                        {...field}
                        className="min-h-[80px]"
                        placeholder="e.g. Built in 1998, roof replaced 2016, finished basement, detached garage"
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="claimsHistory"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Claims in the last 5 years (optional)</FormLabel>
                    <FormControl>
                      <Textarea
                        {...field}
                        className="min-h-[80px]"
                        placeholder="e.g. Hail damage claim in 2022, paid $8,400 against a $12,000 estimate"
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="concerns"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>What worries you most? (optional)</FormLabel>
                    <FormControl>
                      <Textarea
                        {...field}
                        className="min-h-[100px]"
                        placeholder="e.g. My premium jumped 40% at renewal, I'm not sure I'm covered for water damage"
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>3. How to reach you</CardTitle>
              <CardDescription>We'll email your review. A phone number lets us follow up if we have questions.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              <FormField
                control={form.control}
                name="contactPhone"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Phone number</FormLabel>
                    <FormControl>
                      <Input {...field} type="tel" autoComplete="tel" placeholder="(555) 123-4567" />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="contactConsent"
                render={({ field }) => (
                  <FormItem>
                    <div className="flex items-start gap-3">
                      <FormControl>
                        <Checkbox checked={field.value} onCheckedChange={(v) => field.onChange(v === true)} />
                      </FormControl>
                      <div className="space-y-1 leading-none">
                        <FormLabel className="font-normal leading-snug">
                          I agree to be contacted by phone, text or email about my review and related insurance
                          services.
                        </FormLabel>
                        <FormDescription>We never sell your information.</FormDescription>
                      </div>
                    </div>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </CardContent>
          </Card>

          <Card className="border-primary/40 bg-primary/5">
            <CardContent className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-3">
                <ShieldCheck className="mt-1 h-5 w-5 shrink-0 text-primary" />
                <div>
                  <p className="font-semibold">
                    Professional policy review{pricing ? ` — ${formatPrice(pricing.reviewPriceCents)}` : ""}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    Written review in 3–5 business days. Optional 30-minute call
                    {pricing ? ` (${formatPrice(pricing.callPriceCents)})` : ""} after delivery. Secure payment by Stripe.
                  </p>
                </div>
              </div>
              <Button type="submit" size="lg" disabled={isBusy} className="sm:min-w-48">
                {saveCase.isPending || addDocument.isPending
                  ? "Uploading..."
                  : checkout.isPending || isRedirecting
                    ? "Taking you to payment..."
                    : "Continue to payment"}
              </Button>
            </CardContent>
          </Card>

          <Disclaimer />
        </form>
      </Form>
    </div>
  );
}
